import { Component, ChangeDetectionStrategy, OnDestroy, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { AnnotatorComponent, AnnotateResult, Shape } from './annotator.component';
import {
  EMPTY, ENVIRONMENTS, EnvRow, FREQUENCIES, Report, SEVERITIES, checks, collectEnv, envFromUa, toJira, toMarkdown,
} from './report';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { saveBlob } from '../../../lib/files';
import { readJson, readText, removeKey, writeJson, writeText } from '../../../lib/storage';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';
import { pause } from '../../../lib/platform';

interface Attachment {
  id: string;
  name: string;
  kind: 'image' | 'video' | 'other';
  original: Blob;
  current: Blob;
  url: string;
  shapes: Shape[];
}

type TextField = 'title' | 'summary' | 'expected' | 'actual' | 'url' | 'build' | 'testData' | 'logs' | 'notes' | 'otherUa';
const DRAFT = 'app.bugReport.draft';
/** Drafts can hold customer details, so they don't linger on shared computers. */
const DRAFT_DAYS = 7;
const FORMAT = 'app.bugReport.format';

@Component({
  selector: 'app-bug-report',
  imports: [DropZoneComponent, ToolHeaderComponent, AnnotatorComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatChipsModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
  host: { '(paste)': 'onPaste($event)' },
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './bug-report.component.scss',
  templateUrl: './bug-report.component.html',
})
export class BugReportComponent implements OnDestroy {
  readonly SEVERITIES = SEVERITIES; readonly ENVIRONMENTS = ENVIRONMENTS; readonly FREQUENCIES = FREQUENCIES;

  private handoff = inject(HandoffService);

  r: Report = { ...EMPTY, steps: [''] };
  attachments: Attachment[] = [];
  editing: Attachment | null = null;
  format: 'md' | 'jira' = readText(FORMAT) === 'jira' ? 'jira' : 'md';
  thisEnv: EnvRow[] = [];
  otherDevice = false;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  private counter = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    try {
      const d = readJson(DRAFT, null);
      // Drafts from before expiry existed have no date: keep them, they get one on the next save.
      const stale = d && typeof d.savedAt === 'number' && Date.now() - d.savedAt > DRAFT_DAYS * 864e5;
      if (d) delete d.savedAt;
      if (stale) removeKey(DRAFT);
      else if (d) { this.r = { ...EMPTY, ...d, steps: Array.isArray(d.steps) && d.steps.length ? d.steps : [''] }; this.otherDevice = !!d.otherUa; }
    } catch { /* fresh */ }
    void collectEnv().then(e => (this.thisEnv = e));
    this.handoff.receive('/bug-report', h => {
      for (const f of [...(h.files ?? []), ...(h.file ? [h.file] : [])]) this.attach(f);
    });
  }

  ngOnDestroy() { for (const a of this.attachments) URL.revokeObjectURL(a.url); }

  // ── Form ───────────────────────────────────────────────────

  set(field: TextField, e: Event) {
    this.r[field] = (e.target as HTMLInputElement).value;
    this.save();
  }

  /** Chip listbox change: clicking the selected chip again clears it (value undefined). */
  pick(field: 'severity' | 'envName' | 'frequency', v: string | undefined) {
    this.r[field] = v ?? '';
    this.save();
  }

  toggleEnv() { this.r.includeEnv = !this.r.includeEnv; this.save(); }
  setOtherDevice(v: boolean) { this.otherDevice = v; if (!v) this.r.otherUa = ''; this.save(); }
  setFormat(f: 'md' | 'jira') { this.format = f; writeText(FORMAT, f); }

  setStep(i: number, e: Event) { this.r.steps[i] = (e.target as HTMLInputElement).value; this.save(); }

  addStep(after: number) {
    this.r.steps.splice(after + 1, 0, '');
    this.save();
    this.focusStep(after + 1);
  }

  removeStep(i: number) {
    if (this.r.steps.length === 1) return;
    this.r.steps.splice(i, 1);
    this.save();
    this.focusStep(Math.max(0, i - 1));
  }

  stepKey(i: number, e: KeyboardEvent) {
    const el = e.target as HTMLInputElement;
    if (e.key === 'Enter') { e.preventDefault(); this.addStep(i); }
    else if (e.key === 'Backspace' && !el.value && this.r.steps.length > 1) { e.preventDefault(); this.removeStep(i); }
    else if (e.key === 'ArrowUp' && i > 0) { e.preventDefault(); this.focusStep(i - 1); }
    else if (e.key === 'ArrowDown' && i < this.r.steps.length - 1) { e.preventDefault(); this.focusStep(i + 1); }
  }

  /** Pasting a multi-line list into a step splits it into steps, dropping "1." / "-" prefixes. */
  stepPaste(i: number, e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const lines = text.split(/\r?\n/).map(l => l.replace(/^\s*(\d+[.)]|[-*•]|step\s*\d+[:.)-]?)\s*/i, '').trim()).filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    e.stopPropagation();
    const keep = this.r.steps[i].trim() ? [this.r.steps[i]] : [];
    this.r.steps.splice(i, 1, ...keep, ...lines);
    this.save();
    this.focusStep(i + keep.length + lines.length - 1);
  }

  private focusStep(i: number) {
    setTimeout(() => document.querySelector<HTMLInputElement>(`app-bug-report [data-step="${i}"]`)?.focus());
  }

  newReport() {
    if ((this.r.title || this.r.actual || this.attachments.length) && !confirm('Start a new report? The current text and attachments will be cleared.')) return;
    for (const a of this.attachments) URL.revokeObjectURL(a.url);
    this.attachments = [];
    this.r = { ...EMPTY, steps: [''], envName: this.r.envName, build: this.r.build };
    this.otherDevice = false;
    this.save();
  }

  private save() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { writeJson(DRAFT, { ...this.r, savedAt: Date.now() }); }, 300);
  }

  // ── Output ─────────────────────────────────────────────────

  get env(): EnvRow[] { return this.otherDevice && this.r.otherUa.trim() ? envFromUa(this.r.otherUa) : this.otherDevice ? [] : this.thisEnv; }
  get todo() { return checks(this.r); }
  get output() {
    const files = this.attachments.map(a => ({ name: a.name, kind: a.kind }));
    return this.format === 'jira' ? toJira(this.r, this.env, files) : toMarkdown(this.r, this.env, files);
  }

  copyText(text: string, what: string) {
    void this.clip.copy(text, what);
  }

  downloadReport() {
    const slug = this.r.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'bug-report';
    saveBlob(toMarkdown(this.r, this.env, this.attachments), `${slug}.md`, 'text/markdown');
  }

  // ── Attachments ────────────────────────────────────────────

  private attach(file: Blob, name?: string) {
    const type = file.type;
    const kind: Attachment['kind'] = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : 'other';
    const ext = (file as File).name?.split('.').pop() ?? (kind === 'image' ? 'png' : 'bin');
    const n = ++this.counter;
    const fallback = kind === 'image' ? `screenshot-${n}.${ext}` : kind === 'video' ? `recording-${n}.${ext}` : `file-${n}.${ext}`;
    // Pasted screenshots are all called "image.png"; give them distinct names.
    const given = name ?? (file as File).name;
    const finalName = !given || /^image\.(png|jpe?g)$/i.test(given) ? fallback : given;
    this.attachments = [...this.attachments, { id: `a${Date.now()}${n}`, name: finalName, kind, original: file, current: file, url: URL.createObjectURL(file), shapes: [] }];
  }

  onFiles(e: Event) {
    const input = e.target as HTMLInputElement;
    for (const f of Array.from(input.files ?? [])) this.attach(f);
    input.value = '';
  }

  onPaste(e: ClipboardEvent) {
    if (this.editing) return;
    const files = Array.from(e.clipboardData?.files ?? []);
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) this.attach(f);
  }

  attachAll(files: File[]) { for (const f of files) this.attach(f); }

  /** Grab a single frame of a tab/window/screen the user picks, then open it for annotation. */
  async captureScreen() {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, ...({ selfBrowserSurface: 'exclude' } as object) });
    } catch { return; } // cancelled
    try {
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      await pause(300); // let the first real frame arrive
      const c = document.createElement('canvas');
      c.width = video.videoWidth; c.height = video.videoHeight;
      c.getContext('2d')!.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/png'));
      if (blob) { this.attach(blob); this.editing = this.attachments.at(-1)!; }
    } finally {
      stream.getTracks().forEach(t => t.stop());
    }
  }

  annotated(res: AnnotateResult) {
    const a = this.editing!;
    this.editing = null;
    URL.revokeObjectURL(a.url);
    a.shapes = res.shapes;
    a.current = res.shapes.length ? res.blob : a.original;
    a.url = URL.createObjectURL(a.current);
    if (res.shapes.length && !/\.png$/i.test(a.name)) a.name = a.name.replace(/\.[^.]+$/, '') + '.png';
  }

  rename(a: Attachment, e: Event) {
    const v = (e.target as HTMLInputElement).value.trim();
    if (v) a.name = v; else (e.target as HTMLInputElement).value = a.name;
  }

  removeAtt(a: Attachment) {
    URL.revokeObjectURL(a.url);
    this.attachments = this.attachments.filter(x => x !== a);
  }

  async copyImage(a: Attachment) {
    await this.clip.copyImage(a.current.type === 'image/png' ? a.current : this.toPng(a.current), a.id);
  }

  private async toPng(b: Blob): Promise<Blob> {
    const bmp = await createImageBitmap(b);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    return new Promise((res, rej) => c.toBlob(x => (x ? res(x) : rej(new Error('PNG failed'))), 'image/png'));
  }

  saveFile(a: Attachment) { saveBlob(a.current, a.name); }

  saveAll() { this.attachments.forEach((a, i) => setTimeout(() => this.saveFile(a), i * 250)); }
}
