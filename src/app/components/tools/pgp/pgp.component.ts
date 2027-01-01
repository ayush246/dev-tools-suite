import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { injectCopy } from '../../../lib/clipboard.service';
import { saveBlob } from '../../../lib/files';
import { HandoffService } from '../../../lib/handoff.service';
import { LOCALE } from '../../../lib/locale';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { DropZoneComponent } from '../shared/drop-zone.component';
import * as pgp from './pgp';

type Job = 'keys' | 'encrypt' | 'decrypt' | 'sign' | 'verify';
interface Result { title: string; text: string; signer: pgp.Signer | null; file: string }

@Component({
  selector: 'app-pgp',
  imports: [ToolHeaderComponent, DropZoneComponent, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './pgp.component.scss',
  templateUrl: './pgp.component.html',
})
export class PgpComponent {
  readonly JOBS: { id: Job; label: string; about: string; icon: string; go: string }[] = [
    { id: 'encrypt', label: 'Lock a message', about: 'So that only one person can read it', icon: 'lock', go: 'Lock the message' },
    { id: 'decrypt', label: 'Open a message', about: 'That was locked for you', icon: 'lock_open', go: 'Open the message' },
    { id: 'sign', label: 'Sign a text', about: 'To show that it comes from you', icon: 'signature', go: 'Sign the text' },
    { id: 'verify', label: 'Check a signature', about: 'Who signed it, and was it changed?', icon: 'verified', go: 'Check it' },
    { id: 'keys', label: 'Make keys', about: 'A new pair for yourself', icon: 'vpn_key', go: 'Make the keys' },
  ];
  readonly copy = injectCopy();
  readonly job = signal<Job>('encrypt');
  readonly text = signal('');
  /** Somebody else's public key, and your own private key. They are kept while this tool is open and never stored. */
  readonly theirs = signal('');
  readonly mine = signal('');
  readonly pass = signal('');
  readonly shown = signal(false);
  readonly alsoSign = signal(false);
  readonly person = signal({ name: '', email: '', years: 2, kind: 'ecc' as 'ecc' | 'rsa' });
  readonly made = signal<{ publicKey: string; privateKey: string } | null>(null);
  readonly result = signal<Result | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly theirInfo = signal<pgp.KeyInfo[]>([]);
  readonly myInfo = signal<pgp.KeyInfo[]>([]);

  readonly current = computed(() => this.JOBS.find(j => j.id === this.job())!);
  readonly needsTheirs = computed(() => this.job() !== 'sign' && this.job() !== 'keys');
  readonly needsMine = computed(() => this.job() === 'decrypt' || this.job() === 'sign' || (this.job() === 'encrypt' && this.alsoSign()));

  constructor() {
    inject(HandoffService).receive('/pgp', h => { const f = h.file ?? h.files?.[0]; if (f) void this.open(f); else if (h.text) this.place(h.text); });
    for (const [from, to] of [[this.theirs, this.theirInfo], [this.mine, this.myInfo]] as const) effect(async () => {
      const text = from(), found = text.trim() ? await pgp.keys(text).then(k => Promise.all(k.map(pgp.info))).catch(() => []) : [];
      if (text === from()) to.set(found);
    });
  }
  pick(j: Job) { this.job.set(j); this.forget(); }
  private forget() { this.result.set(null); this.error.set(''); }
  edit(which: 'text' | 'theirs' | 'mine' | 'pass', v: string) { this[which].set(v); this.forget(); }
  who(p: Partial<ReturnType<typeof this.person>>) { this.person.update(x => ({ ...x, ...p })); this.error.set(''); }
  /** Puts text where it belongs, going by its first line. */
  place(t: string) {
    this.forget();
    if (/BEGIN PGP PRIVATE KEY/.test(t)) { this.mine.set(t); if (this.job() === 'keys' || this.job() === 'verify') this.job.set('decrypt'); }
    else if (/BEGIN PGP PUBLIC KEY/.test(t)) { this.theirs.set(t); if (this.job() === 'keys' || this.job() === 'sign') this.job.set('encrypt'); }
    else if (/BEGIN PGP MESSAGE/.test(t)) { this.text.set(t); this.job.set('decrypt'); }
    else if (/BEGIN PGP SIGNED/.test(t)) { this.text.set(t); this.job.set('verify'); }
    else this.text.set(t);
  }
  async open(f: File) {
    if (f.size > 5e6) { this.error.set('This file is too big for here. Files up to 5 MB work.'); return; }
    const t = await f.text();
    if (/\u0000|\uFFFD/.test(t.slice(0, 2000))) this.error.set('This file isn\'t text. Ask for it in "ASCII armor", which starts with -----BEGIN PGP'); else this.place(t);
  }

  async go() {
    if (this.busy()) return;
    this.busy.set(true); this.forget();
    const text = this.text(), theirs = this.theirs(), mine = this.mine(), pass = this.pass();
    try {
      if (this.job() !== 'keys' && !text.trim()) throw new Error('Add the text first.');
      if ((this.job() === 'encrypt' || this.job() === 'verify') && !theirs.trim()) throw new Error(this.job() === 'encrypt' ? 'Add the public key of the person you write to.' : 'Add the public key of the person who signed.');
      switch (this.job()) {
        case 'keys': { const p = this.person(); this.made.set(null); this.made.set(await pgp.create(p.name, p.email, pass, p.years, p.kind)); break; }
        case 'encrypt': this.result.set({ title: 'Locked message', text: await pgp.encrypt(text, theirs, this.alsoSign() ? { key: mine, passphrase: pass } : undefined), signer: null, file: 'message.asc' }); break;
        case 'decrypt': { const r = await pgp.decrypt(text, mine, pass, theirs); this.result.set({ title: 'The message', ...r, file: 'message.txt' }); break; }
        case 'sign': this.result.set({ title: 'Signed text', text: await pgp.sign(text, mine, pass), signer: null, file: 'signed.asc' }); break;
        case 'verify': { const r = await pgp.verify(text, theirs); this.result.set({ title: 'The signed text', ...r, file: 'message.txt' }); break; }
      }
    } catch (e) { this.error.set((e as Error).message); } finally { this.busy.set(false); }
  }
  /** Use the new keys right away. */
  useMade() { const k = this.made(); if (k) { this.mine.set(k.privateKey); this.theirs.set(k.publicKey); this.pick('encrypt'); } }
  async example() {
    this.forget(); this.busy.set(true);
    try {
      const k = await pgp.create('Alex Sample', 'alex@example.com', '', 2, 'ecc');
      this.theirs.set(k.publicKey); this.mine.set(k.privateKey); this.pass.set(''); this.alsoSign.set(false);
      this.text.set('Hello Alex,\n\nthe new price list is ready. Please keep it to yourself until Monday.\n\nMia'); this.job.set('encrypt');
    } finally { this.busy.set(false); }
    await this.go();
  }
  clear() { this.text.set(''); this.theirs.set(''); this.mine.set(''); this.pass.set(''); this.made.set(null); this.person.set({ name: '', email: '', years: 2, kind: 'ecc' }); this.forget(); }
  save(text: string, name: string) { saveBlob(text, name, 'text/plain;charset=utf-8'); }
  day(d: Date) { return d.toLocaleDateString(LOCALE, { dateStyle: 'medium' }); }
  says(s: pgp.Signer): { icon: string; good: boolean; title: string; text: string } {
    switch (s.state) {
      case 'good': return { icon: 'verified', good: true, title: 'The signature is right', text: `Signed with the key of ${s.who}, and not changed since.` };
      case 'bad': return { icon: 'gpp_bad', good: false, title: 'The signature is wrong', text: `The text was changed after signing, or the key of ${s.who} wasn't valid then. Don't rely on it.` };
      case 'unknown': return { icon: 'help', good: false, title: 'Signed by someone else', text: `It was signed with key ${s.who}. Add that person's public key to check it.` };
      case 'none': return { icon: 'info', good: false, title: 'Not signed', text: 'Nothing in the message proves who wrote it.' };
    }
  }
}
