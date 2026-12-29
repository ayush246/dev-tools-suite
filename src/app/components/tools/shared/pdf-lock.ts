/** Adding and removing PDF passwords, with qpdf running inside the browser. */
import createQpdf from '@neslinesli93/qpdf-wasm';

interface Qpdf { callMain(args: string[]): number; FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array } }
type Create = (o: { locateFile: () => string }) => Promise<Qpdf>;

/** Each run gets a fresh copy, so nothing of one file stays in memory for the next. Null when it failed. */
async function run(input: Uint8Array, args: string[]): Promise<Uint8Array | null> {
  const q = await (createQpdf as unknown as Create)({ locateFile: () => '/qpdf/qpdf.wasm' });
  q.FS.writeFile('/in.pdf', input);
  // 0 = fine, 3 = fine, with remarks about the file.
  try { const code = q.callMain(args); return code === 0 || code === 3 ? q.FS.readFile('/out') : null; } catch { return null; }
}

export type Unlocked = { bytes: Uint8Array; mayChange: boolean } | 'wrong';
/**
 * Opens a PDF with its password. A PDF can also open freely, or with one password, while its owner has barred changes;
 * `mayChange` is false then, and only the owner's password makes it true.
 */
export async function unlockPdf(input: Uint8Array, password: string): Promise<Unlocked> {
  const pw = '--password=' + password, facts = await run(input, [pw, '--json', '--json-key=encrypt', '/in.pdf', '/out']);
  // pdf.js has read the file by now, so the password is the only thing that can be wrong.
  if (!facts) return 'wrong';
  const { encrypt } = JSON.parse(new TextDecoder().decode(facts)) as { encrypt: { ownerpasswordmatched: boolean; capabilities: { modify: boolean } } };
  const out = await run(input, [pw, '--decrypt', '/in.pdf', '/out']);
  if (!out) throw new Error('This PDF couldn\'t be unlocked. It may be damaged.');
  return { bytes: out, mayChange: encrypt.ownerpasswordmatched || encrypt.capabilities.modify };
}

/** Nobody can open the result without `password` (AES-256, as in Acrobat). */
export async function lockPdf(input: Uint8Array, password: string): Promise<Uint8Array> {
  const out = await run(input, ['/in.pdf', '--encrypt', '--user-password=' + password, '--owner-password=' + password, '--bits=256', '--', '/out']);
  if (!out) throw new Error('The password couldn\'t be added.');
  return out;
}

export type Why = 'locked' | 'wrong' | 'owner' | 'owner-wrong';
/** Asks until the password is right; null when the person gives up. */
export async function unlockWith(ask: (why: Why) => Promise<string | null>, input: Uint8Array, first: 'locked' | 'owner', change: boolean): Promise<{ bytes: Uint8Array; mayChange: boolean } | null> {
  for (let why: Why = first; ;) {
    const password = await ask(why);
    if (password === null) return null;
    const got = await unlockPdf(input, password);
    if (got !== 'wrong' && (got.mayChange || !change)) return got;
    // The opening password was right, but it isn't the owner's.
    why = got === 'wrong' ? (why.startsWith('owner') ? 'owner-wrong' : 'wrong') : why.startsWith('owner') ? 'owner-wrong' : 'owner';
  }
}
