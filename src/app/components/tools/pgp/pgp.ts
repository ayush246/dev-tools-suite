/** PGP with OpenPGP.js. Errors carry a message fit to show. */
import {
  Key, PrivateKey, PublicKey, createCleartextMessage, createMessage, decrypt as open, decryptKey, encrypt as lock, generateKey, readCleartextMessage, readKey, readMessage, readPrivateKey, sign as signText, verify as verifyText,
} from 'openpgp';

export interface KeyInfo { users: string[]; fingerprint: string; created: Date; /** null: never. */ expires: Date | null; expired: boolean; secret: boolean; /** The private key needs its passphrase. */ locked: boolean }
export interface Signer { state: 'good' | 'bad' | 'unknown' | 'none'; /** Who the key belongs to, or the ID of a key that isn't here. */ who: string }

const BLOCK = (kind: string) => new RegExp(`-----BEGIN PGP ${kind}-----[\\s\\S]*?-----END PGP ${kind}-----`, 'g');
/** Mail programs put "> " or spaces in front of lines. */
const clean = (s: string) => s.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/^(?:>\s?)+/, '').trim()).join('\n');
export const fingerprint = (k: Key) => k.getFingerprint().toUpperCase().replace(/(.{4})(?=.)/g, '$1 ');

/** Every key in the text; a private key counts as its public half too. */
export async function keys(text: string): Promise<Key[]> {
  const t = clean(text), blocks = [...(t.match(BLOCK('PUBLIC KEY BLOCK')) ?? []), ...(t.match(BLOCK('PRIVATE KEY BLOCK')) ?? [])];
  if (!blocks.length) throw new Error('There is no PGP key in this text. A key starts with -----BEGIN PGP PUBLIC KEY BLOCK-----');
  try { return await Promise.all(blocks.map(armoredKey => readKey({ armoredKey }))); } catch { throw new Error('This key is damaged or incomplete. Copy all of it, with the BEGIN and END lines.'); }
}
export async function info(k: Key): Promise<KeyInfo> {
  const until = await k.getExpirationTime().catch(() => null), expires = until instanceof Date ? until : null;
  return { users: k.getUserIDs(), fingerprint: fingerprint(k), created: k.getCreationTime(), expires, expired: until === null || (!!expires && expires.getTime() < Date.now()), secret: k.isPrivate(), locked: k.isPrivate() && !(k as PrivateKey).isDecrypted() };
}

async function unlocked(text: string, passphrase: string): Promise<PrivateKey> {
  const block = clean(text).match(BLOCK('PRIVATE KEY BLOCK'))?.[0];
  if (!block) throw new Error('Add your private key. It starts with -----BEGIN PGP PRIVATE KEY BLOCK-----');
  let k: PrivateKey;
  try { k = await readPrivateKey({ armoredKey: block }); } catch { throw new Error('Your private key is damaged or incomplete.'); }
  if (k.isDecrypted()) return k;
  if (!passphrase) throw new Error('Your private key has a passphrase. Type it below the key.');
  try { return await decryptKey({ privateKey: k, passphrase }); } catch { throw new Error('That isn\'t the passphrase of your private key.'); }
}
const pub = (list: Key[]): PublicKey[] => list.map(k => k.toPublic());

export async function create(name: string, email: string, passphrase: string, years: number, strong: 'ecc' | 'rsa'): Promise<{ publicKey: string; privateKey: string }> {
  const user = { ...(name.trim() ? { name: name.trim() } : {}), ...(email.trim() ? { email: email.trim() } : {}) };
  if (!user.name && !user.email) throw new Error('Fill in a name or an email address.');
  if (user.email && !/^[^\s@<>]+@[^\s@<>]+$/.test(user.email)) throw new Error('This email address isn\'t complete.');
  const common = { userIDs: [user], passphrase: passphrase || undefined, keyExpirationTime: Math.round(years * 365.25 * 86400), format: 'armored' as const };
  // The older form of Curve25519 opens in every PGP program in use.
  const k = await (strong === 'rsa' ? generateKey({ ...common, type: 'rsa', rsaBits: 4096 }) : generateKey({ ...common, type: 'ecc', curve: 'curve25519Legacy' }));
  return { publicKey: k.publicKey, privateKey: k.privateKey };
}

export async function encrypt(text: string, to: string, from?: { key: string; passphrase: string }): Promise<string> {
  const encryptionKeys = pub(await keys(to)), signingKeys = from ? await unlocked(from.key, from.passphrase) : undefined;
  try { return String(await lock({ message: await createMessage({ text }), encryptionKeys, signingKeys })); } catch (e) {
    throw new Error(/expired/i.test(String(e)) ? 'This public key has expired. Ask for a new one.' : 'The message couldn\'t be locked with this key. It may be expired, withdrawn or only meant for signing.');
  }
}

/** Who signed, as far as the keys at hand can tell. */
async function signer(signatures: { keyID: { toHex(): string }; verified: Promise<true> }[], known: Key[]): Promise<Signer> {
  if (!signatures.length) return { state: 'none', who: '' };
  for (const s of signatures) {
    const k = known.find(x => x.getKeys(s.keyID as never).length);
    if (!k) continue;
    try { await s.verified; return { state: 'good', who: k.getUserIDs()[0] ?? fingerprint(k) }; } catch { return { state: 'bad', who: k.getUserIDs()[0] ?? fingerprint(k) }; }
  }
  await Promise.allSettled(signatures.map(s => s.verified));
  return { state: 'unknown', who: signatures[0].keyID.toHex().toUpperCase() };
}

export async function decrypt(text: string, key: string, passphrase: string, from = ''): Promise<{ text: string; signer: Signer }> {
  const armored = clean(text).match(BLOCK('MESSAGE'))?.[0];
  if (!armored) throw new Error('There is no locked message in this text. It starts with -----BEGIN PGP MESSAGE-----');
  const mine = await unlocked(key, passphrase), known = from.trim() ? await keys(from) : [];
  let message;
  try { message = await readMessage({ armoredMessage: armored }); } catch { throw new Error('This message is damaged or incomplete. Copy all of it, with the BEGIN and END lines.'); }
  try {
    const r = await open({ message, decryptionKeys: mine, verificationKeys: known.length ? pub(known) : undefined });
    return { text: String(r.data), signer: await signer(r.signatures as never, known) };
  } catch (e) {
    throw new Error(/session key|no decryption key|not found/i.test(String(e)) ? 'This message was locked for a different key than yours.' : 'This message couldn\'t be opened. It may have been changed on the way.');
  }
}

/** The text stays readable, with the signature under it. */
export async function sign(text: string, key: string, passphrase: string): Promise<string> {
  const mine = await unlocked(key, passphrase);
  try { return await signText({ message: await createCleartextMessage({ text }), signingKeys: mine }); } catch { throw new Error('This key can\'t sign. It may have expired.'); }
}

export async function verify(text: string, from: string): Promise<{ text: string; signer: Signer }> {
  const block = text.replace(/\r\n?/g, '\n').match(/-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?-----END PGP SIGNATURE-----/)?.[0];
  if (!block) throw new Error('There is no signed message in this text. It starts with -----BEGIN PGP SIGNED MESSAGE-----');
  const known = await keys(from);
  let message;
  try { message = await readCleartextMessage({ cleartextMessage: block }); } catch { throw new Error('This signed message is damaged or incomplete.'); }
  const r = await verifyText({ message, verificationKeys: pub(known) });
  return { text: String(r.data), signer: await signer(r.signatures as never, known) };
}
