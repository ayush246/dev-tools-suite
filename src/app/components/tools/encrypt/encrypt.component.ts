import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { Header, LockError, UnlockedFile, hasArmor, lockFiles, lockMessage, peek, unlockFiles, unlockMessage } from './lock';
import { passphrase, passphraseBits, strength } from './passwords';
import { saveBlob, formatBytes } from '../../../lib/files';
import { injectCopy } from '../../../lib/clipboard.service';
import { DropZoneComponent } from '../shared/drop-zone.component';

type Mode = 'lock' | 'unlock';
type What = 'message' | 'files';

const STRENGTH_COLOR = ['var(--mat-sys-error)', 'var(--app-orange-ink)', 'var(--app-warn-ink)', 'var(--app-green-ink)', 'var(--app-green-ink)'];

/**
 * Encrypt a File or Message: password-based AES-256-GCM (see lock.ts). Everything happens in this
 * browser tab. Passwords, messages and results live in memory only and are wiped on Reset and when
 * the user switches to another tool.
 */
@Component({
  selector: 'app-encrypt',
  imports: [DropZoneComponent, ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './encrypt.component.html',
  styleUrl: './encrypt.component.scss',
})
export class EncryptComponent {
  private host = inject(ElementRef<HTMLElement>);
  readonly STRENGTH_COLOR = STRENGTH_COLOR;

  readonly mode = signal<Mode>('lock');
  readonly what = signal<What>('message');
  readonly busy = signal<{ label: string; pct: number | null } | null>(null);
  readonly error = signal('');
  readonly note = signal('');
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  // Lock
  readonly msg = signal('');
  readonly files = signal<File[]>([]);
  readonly pw = signal('');
  readonly pw2 = signal('');
  readonly showPw = signal(false);
  readonly suggested = signal('');
  readonly lockedText = signal('');
  readonly lockedBlob = signal<{ blob: Blob; name: string } | null>(null);

  // Unlock
  readonly input = signal('');
  readonly inFile = signal<{ file: File; header: Header } | null>(null);
  readonly upw = signal('');
  readonly showUpw = signal(false);
  readonly plain = signal<string | null>(null);
  readonly outFiles = signal<UnlockedFile[]>([]);

  readonly strength = computed(() => strength(this.pw()));
  readonly mismatch = computed(() => !!this.pw2() && this.pw() !== this.pw2());
  readonly totalSize = computed(() => this.files().reduce((s, f) => s + f.size, 0));
  readonly looksLocked = computed(() => this.what() === 'message' && hasArmor(this.msg()));
  readonly canLock = computed(() => !this.busy() && !!this.pw() && this.pw() === this.pw2() && this.strength().score >= 1
    && (this.what() === 'message' ? !!this.msg() : this.files().length > 0));
  readonly canUnlock = computed(() => !this.busy() && !!this.upw() && (!!this.inFile() || hasArmor(this.input())));
  readonly lockHint = computed(() => {
    if (this.what() === 'message' ? !this.msg() : !this.files().length) return this.what() === 'message' ? 'Type a message first.' : 'Add a file first.';
    if (!this.pw()) return 'Choose a password.';
    if (this.strength().score === 0) return 'Choose a stronger password.';
    if (!this.pw2()) return 'Type the password again.';
    if (this.mismatch()) return "The passwords don't match.";
    return '';
  });
  readonly hasAnything = computed(() => !!(this.msg() || this.files().length || this.pw() || this.pw2() || this.input() || this.inFile() || this.upw()
    || this.lockedText() || this.lockedBlob() || this.plain() !== null || this.outFiles().length || this.error() || this.note()));
  readonly hasResult = computed(() => !!this.lockedText() || !!this.lockedBlob() || this.plain() !== null || this.outFiles().length > 0);

  constructor() {
    inject(HandoffService).receive('/encrypt', h => {
      this.reset();
      const files = h.files ?? (h.file ? [h.file] : []);
      if (h.mode === 'unlock') { this.setMode('unlock'); if (h.text) this.setInput(h.text); void this.openLocked(files); }
      else if (files.length) { this.setMode('lock'); this.what.set('files'); this.addFiles(files); }
      else if (h.text) this.setMsg(h.text);
    });
    // Leaving the tool wipes secrets (the keep-alive layout keeps the component mounted).
    inject(Router).events.pipe(filter(e => e instanceof NavigationEnd), takeUntilDestroyed(inject(DestroyRef)))
      .subscribe(e => { if (!(e as NavigationEnd).urlAfterRedirects.startsWith('/encrypt')) this.reset(); });
  }

  setMode(m: Mode) {
    if (m === this.mode()) return;
    this.mode.set(m);
    this.error.set(''); this.note.set('');
  }

  // ── Lock ────────────────────────────────────────────────────────────────────────────
  setMsg(v: string) {
    // Pasting a locked message into Lock means they meant to unlock it.
    if (hasArmor(v)) { this.msg.set(''); this.mode.set('unlock'); this.setInput(v); this.note.set('That is a locked message, so it was opened for unlocking.'); return; }
    this.msg.set(v); this.clearLockResult();
  }
  setPw(v: string) { this.pw.set(v); this.suggested.set(''); this.clearLockResult(); }
  setPw2(v: string) { this.pw2.set(v); this.clearLockResult(); }

  suggest() {
    const p = passphrase(5);
    this.pw.set(p); this.pw2.set(p); this.suggested.set(p); this.showPw.set(true);
    this.clearLockResult();
  }
  readonly suggestBits = Math.round(passphraseBits(5));

  addFiles(list: FileList | File[] | null) {
    if (!list?.length) return;
    const add = Array.from(list);
    this.files.update(f => [...f, ...add.filter(a => !f.some(x => x.name === a.name && x.size === a.size && x.lastModified === a.lastModified))]);
    this.clearLockResult();
  }
  removeFile(i: number) { this.files.update(f => f.filter((_, k) => k !== i)); this.clearLockResult(); }

  /** Goes up whenever something changes, so work started before the change never shows its result. */
  private run = 0;

  async lock() {
    if (!this.canLock()) return;
    this.error.set(''); this.clearLockResult();
    const run = this.run;
    try {
      if (this.what() === 'message') {
        this.busy.set({ label: 'Locking…', pct: null });
        const text = await lockMessage(this.msg(), this.pw());
        if (run === this.run) this.lockedText.set(text);
      } else {
        const files = this.files();
        this.busy.set({ label: 'Making the key from your password…', pct: null });
        const blob = await lockFiles(files, this.pw(), { onProgress: (d, t) => this.busy.set({ label: 'Locking…', pct: t ? d / t * 100 : 100 }) });
        const name = files.length === 1 ? files[0].name + '.locked' : `${files.length} files ${new Date().toLocaleDateString('en-CA')}.locked`;
        if (run === this.run) this.lockedBlob.set({ blob, name });
      }
    } catch (e) {
      if (run === this.run) this.error.set('Could not lock: ' + (e as Error).message);
    } finally { this.busy.set(null); }
  }

  private clearLockResult() { this.run++; this.lockedText.set(''); this.lockedBlob.set(null); }

  // ── Unlock ──────────────────────────────────────────────────────────────────────────
  setInput(v: string) { this.input.set(v); this.inFile.set(null); this.clearUnlockResult(); this.error.set(''); }
  setUpw(v: string) { this.run++; this.upw.set(v); this.error.set(''); }

  async openLocked(list: FileList | File[] | null) {
    const file = list?.[0];
    if (!file) return;
    this.error.set(''); this.clearUnlockResult();
    const header = await peek(file);
    if (header) { this.inFile.set({ file, header }); this.input.set(''); return; }
    // A saved .txt of a locked message works too.
    if (file.size < 50 * 1024 * 1024) {
      const text = await file.text().catch(() => '');
      if (hasArmor(text)) { this.setInput(text); return; }
    }
    this.error.set(`"${file.name}" was not locked with this tool, so it can't be unlocked here.`);
  }

  async unlock() {
    if (!this.canUnlock()) return;
    this.error.set(''); this.clearUnlockResult();
    const run = this.run;
    try {
      const f = this.inFile();
      if (f) {
        this.busy.set({ label: 'Checking the password…', pct: null });
        const out = await unlockFiles(f.file, this.upw(), (d, t) => this.busy.set({ label: 'Unlocking…', pct: d / t * 100 }));
        if (run === this.run) this.outFiles.set(out);
      } else {
        this.busy.set({ label: 'Unlocking…', pct: null });
        const text = await unlockMessage(this.input(), this.upw());
        if (run === this.run) this.plain.set(text);
      }
    } catch (e) {
      if (run === this.run) this.error.set(e instanceof LockError ? e.message : 'Could not unlock: ' + (e as Error).message);
    } finally { this.busy.set(null); }
  }

  private clearUnlockResult() { this.run++; this.plain.set(null); this.outFiles.set([]); }

  // ── Shared ──────────────────────────────────────────────────────────────────────────

  async onFiles(files: File[]) {
    // A locked file dropped anywhere goes to Unlock, everything else to Lock.
    const header = files.length === 1 ? await peek(files[0]) : null;
    if (header) {
      if (this.mode() === 'lock') this.note.set('That file is already locked, so it was opened for unlocking.');
      this.mode.set('unlock');
      this.openLocked(files);
    } else if (this.mode() === 'unlock') {
      this.openLocked(files);
    } else {
      this.what.set('files');
      this.addFiles(files);
    }
  }

  exampleLock() {
    this.reset(); this.mode.set('lock'); this.what.set('message');
    this.msg.set('Guest Wi-Fi for the sales conference (made-up example)\nNetwork: Example-Events\nPassword: sunflower-harbour-42');
    this.suggest();
  }

  async exampleUnlock() {
    this.reset(); this.mode.set('unlock');
    const pw = 'river-lamp-orange-cloud';
    this.busy.set({ label: 'Making a sample…', pct: null });
    try { this.input.set(await lockMessage('Hello! This is a made-up example. The meeting room code is 4821.', pw)); }
    finally { this.busy.set(null); }
    this.note.set(`Sample locked message below. The password is: ${pw}`);
  }

  switchToUnlock() {
    const text = this.msg();
    this.mode.set('unlock');
    this.setInput(text);
    this.msg.set('');
  }

  async copy(text: string, what: string) {
    await this.clip.copy(text, what);
  }

  download(blob: Blob, name: string) {
    saveBlob(blob, name);
  }
  downloadText() { this.download(new Blob([this.lockedText()], { type: 'text/plain' }), 'locked-message.txt'); }
  downloadAll() { this.outFiles().forEach((f, i) => setTimeout(() => this.download(f.blob, f.name), i * 400)); }

  onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (e.target as HTMLElement).tagName === 'INPUT')) {
      e.preventDefault();
      this.mode() === 'lock' ? this.lock() : this.unlock();
    }
  }

  /** Wipe everything secret. */
  reset() {
    this.msg.set(''); this.files.set([]); this.pw.set(''); this.pw2.set(''); this.suggested.set(''); this.showPw.set(false);
    this.clearLockResult();
    this.input.set(''); this.inFile.set(null); this.upw.set(''); this.showUpw.set(false); this.clearUnlockResult();
    this.error.set(''); this.note.set('');
    this.host.nativeElement.querySelectorAll('input[type=file]').forEach((i: HTMLInputElement) => i.value = '');
  }

  readonly size = formatBytes;
}
