/**
 * WebCrypto parts of the Certificate Reader: signature checks, fingerprints, deriving a public
 * key from a private key, chain ordering and plain-language findings.
 */
import { hex, intBytes, kids, parseDer } from './asn1';
import { Cert, PrivKey, PubKey, SigAlg } from './x509';
import { fromBase64, toHex } from '../../../lib/bytes';

const subtle = () => globalThis.crypto.subtle;

export type SigResult = 'ok' | 'bad' | 'unsupported';

/** DER ECDSA signature (SEQUENCE { r, s }) → raw r‖s of the curve's size. */
export function ecdsaRaw(der: Uint8Array, size: number): Uint8Array {
  const [r, s] = kids(parseDer(der));
  const out = new Uint8Array(size * 2);
  const rb = intBytes(r), sb = intBytes(s);
  if (rb.length > size || sb.length > size) throw new Error('Bad ECDSA signature');
  out.set(rb, size - rb.length); out.set(sb, size * 2 - sb.length);
  return out;
}

const CURVE_SIZE: Record<string, number> = { 'P-256': 32, 'P-384': 48, 'P-521': 66 };

/** Check `signature` over `data` with `key` (the signer's public key). */
export async function verify(data: Uint8Array, signature: Uint8Array, alg: SigAlg, key: PubKey): Promise<SigResult> {
  try {
    const d = data as BufferSource;
    if (key.type === 'RSA' && alg.pss) {
      const k = await subtle().importKey('spki', key.spki as BufferSource, { name: 'RSA-PSS', hash: alg.pss.hash }, false, ['verify']);
      return await subtle().verify({ name: 'RSA-PSS', saltLength: alg.pss.salt }, k, signature as BufferSource, d) ? 'ok' : 'bad';
    }
    if (key.type === 'RSA' && alg.hash && alg.name.includes('RSA')) {
      if (alg.hash === 'MD5' || alg.hash === 'SHA-224') return 'unsupported';
      const k = await subtle().importKey('spki', key.spki as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: alg.hash }, false, ['verify']);
      return await subtle().verify('RSASSA-PKCS1-v1_5', k, signature as BufferSource, d) ? 'ok' : 'bad';
    }
    if (key.type === 'EC' && alg.name.startsWith('ECDSA') && alg.hash && key.webcryptoCurve && alg.hash !== 'SHA-224') {
      const k = await subtle().importKey('spki', key.spki as BufferSource, { name: 'ECDSA', namedCurve: key.webcryptoCurve }, false, ['verify']);
      return await subtle().verify({ name: 'ECDSA', hash: alg.hash }, k, ecdsaRaw(signature, CURVE_SIZE[key.webcryptoCurve]) as BufferSource, d) ? 'ok' : 'bad';
    }
    if (key.type === 'Ed25519' && alg.name === 'Ed25519') {
      const k = await subtle().importKey('spki', key.spki as BufferSource, { name: 'Ed25519' }, false, ['verify']);
      return await subtle().verify({ name: 'Ed25519' }, k, signature as BufferSource, d) ? 'ok' : 'bad';
    }
    return 'unsupported';
  } catch (e) {
    // A key/algorithm mismatch is a bad signature; an unknown algorithm is "can't check".
    return (e as Error)?.name === 'NotSupportedError' ? 'unsupported' : alg.name.startsWith(key.type === 'EC' ? 'ECDSA' : key.type) ? 'bad' : 'unsupported';
  }
}

export async function fingerprints(der: Uint8Array): Promise<{ sha256: string; sha1: string }> {
  const [a, b] = await Promise.all([subtle().digest('SHA-256', der as BufferSource), subtle().digest('SHA-1', der as BufferSource)]);
  return { sha256: hex(new Uint8Array(a), ':').toUpperCase(), sha1: hex(new Uint8Array(b), ':').toUpperCase() };
}

/** Public-key identity of a private key, deriving it with WebCrypto when the key file doesn't carry it. */
export async function resolveKey(k: PrivKey): Promise<string | null> {
  if (k.id) return k.id;
  try {
    if (k.type === 'EC' && k.webcryptoCurve) {
      const key = await subtle().importKey('pkcs8', k.pkcs8 as BufferSource, { name: 'ECDSA', namedCurve: k.webcryptoCurve }, true, ['sign']);
      const jwk = await subtle().exportKey('jwk', key);
      return `EC:04${b64urlHex(jwk.x!)}${b64urlHex(jwk.y!)}`;
    }
    if (k.type === 'Ed25519') {
      const key = await subtle().importKey('pkcs8', k.pkcs8 as BufferSource, { name: 'Ed25519' }, true, ['sign']);
      const jwk = await subtle().exportKey('jwk', key);
      return `Ed25519:${b64urlHex(jwk.x!)}`;
    }
  } catch { /* unsupported in this browser */ }
  return null;
}

const b64urlHex = (s: string) => toHex(fromBase64(s));

// ── Findings ─────────────────────────────────────────────────────────────────────────────

export type Level = 'bad' | 'warn' | 'ok' | 'info';
export interface Finding { level: Level; title: string; detail?: string }

const DAY = 86_400_000;
export const daysLeft = (c: Cert, now = Date.now()) => Math.floor((c.notAfter.getTime() - now) / DAY);

/** The longest a public website certificate may last depends on the day it was made (CA/Browser Forum rules). */
const LONGEST: [number, number][] = [[Date.UTC(2029, 2, 15), 47], [Date.UTC(2027, 2, 15), 100], [Date.UTC(2026, 2, 15), 200], [Date.UTC(2020, 8, 1), 398]];
const longest = (made: number) => LONGEST.find(([from]) => made >= from)?.[1] ?? Infinity;

export function certFindings(c: Cert, isLeaf: boolean, now = Date.now()): Finding[] {
  const f: Finding[] = [];
  const left = daysLeft(c, now);
  if (c.notBefore.getTime() > now) f.push({ level: 'bad', title: 'Not valid yet', detail: `It only starts working on ${fmt(c.notBefore)}. Check the server's clock, or wait.` });
  if (left < 0) f.push({ level: 'bad', title: `Expired ${-left} ${-left === 1 ? 'day' : 'days'} ago`, detail: 'Browsers will show a security warning. Renew it and install the new certificate.' });
  else if (left <= 30) f.push({ level: 'warn', title: `Expires in ${left} ${left === 1 ? 'day' : 'days'}`, detail: 'Renew it soon so visitors never see a warning.' });
  if (c.key.type === 'RSA' && c.key.bits < 2048) f.push({ level: 'bad', title: `Weak key: RSA ${c.key.bits}-bit`, detail: 'Browsers reject RSA keys under 2048 bits. Make a new key of 2048 bits or more.' });
  if (c.sigAlg.weak && !c.selfIssued) f.push({ level: 'bad', title: `Weak signature: ${c.sigAlg.name}`, detail: 'MD5 and SHA-1 signatures can be forged and are rejected by browsers. Reissue with SHA-256.' });
  if (isLeaf && !c.ca) {
    if (!c.san.length) f.push({ level: 'bad', title: 'No subject alternative names', detail: 'Browsers ignore the Common Name and only trust names in this list, so this certificate won\'t work for websites.' });
    const life = Math.round((c.notAfter.getTime() - c.notBefore.getTime()) / DAY);
    const most = longest(c.notBefore.getTime());
    if (life > most && !c.selfIssued)
      f.push({ level: 'warn', title: `Valid for ${life} days`, detail: `Browsers reject public website certificates valid for more than ${most} days.` });
    if (c.eku.length && !c.eku.includes('Website (TLS server)') && !c.eku.includes('Any purpose'))
      f.push({ level: 'info', title: 'Not for websites', detail: `It is meant for: ${c.eku.join(', ')}.` });
  }
  if (!f.some(x => x.level === 'bad' || x.level === 'warn')) f.push({ level: 'ok', title: left >= 0 ? `Valid for another ${left} days` : 'Valid' });
  return f;
}

export const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// ── Chain ────────────────────────────────────────────────────────────────────────────────

export interface Link { index: number; issuer: number | null; sig: SigResult | 'self' | 'missing'; selfSig?: SigResult }
export interface ChainReport {
  order: number[];             // indices into certs, leaf → top
  links: Link[];               // parallel to `order`
  unrelated: number[];         // certs that don't belong to the chain
  inOrder: boolean;            // input already leaf-first and consecutive
  findings: Finding[];
}

const issues = (child: Cert, parent: Cert) =>
  child.issuer.canon === parent.subject.canon && (!child.aki || !parent.ski || child.aki === parent.ski);

export async function analyseChain(certs: Cert[]): Promise<ChainReport> {
  const n = certs.length;
  // Who issued whom (verifying the signature when several candidates match by name).
  const issuer: (number | null)[] = Array(n).fill(null);
  const sig: (SigResult | null)[] = Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    if (certs[i].selfIssued) continue;
    const cands = certs.map((p, j) => j).filter(j => j !== i && issues(certs[i], certs[j]));
    for (const j of cands) {
      const r = await verify(certs[i].tbs, certs[i].signature, certs[i].sigAlg, certs[j].key);
      if (issuer[i] === null || r === 'ok') { issuer[i] = j; sig[i] = r; }
      if (r === 'ok') break;
    }
  }
  const isIssuerOfSomeone = (j: number) => issuer.some((p, i) => p === j && i !== j);
  const leaves = certs.map((_, i) => i).filter(i => !isIssuerOfSomeone(i));
  // Prefer an end-entity certificate as the leaf, then the first one given.
  const leaf = leaves.find(i => !certs[i].ca) ?? leaves[0] ?? 0;
  const order: number[] = [];
  for (let at: number | null = leaf; at !== null && !order.includes(at); at = issuer[at]) order.push(at);
  const links: Link[] = [];
  for (const i of order) {
    const c = certs[i];
    if (c.selfIssued) links.push({ index: i, issuer: null, sig: 'self', selfSig: await verify(c.tbs, c.signature, c.sigAlg, c.key) });
    else links.push({ index: i, issuer: issuer[i], sig: issuer[i] === null ? 'missing' : sig[i]! });
  }
  const unrelated = certs.map((_, i) => i).filter(i => !order.includes(i));
  const inOrder = order.every((v, k) => v === k);
  const f: Finding[] = [];
  const name = (i: number) => `"${certs[i].subject.cn}"`;

  if (n > 1 && !inOrder) f.push({ level: 'warn', title: 'The certificates are in the wrong order', detail: 'Servers must send the website certificate first, then each intermediate in turn. Use "Copy in the right order" below.' });
  for (const l of links) {
    if (l.sig === 'bad') f.push({ level: 'bad', title: `${name(l.index)} was not signed by ${name(l.issuer!)}`, detail: 'The names match but the signature doesn\'t. You may have an old or wrong intermediate — download the current one from your certificate provider.' });
    if (l.sig === 'self' && l.selfSig === 'bad') f.push({ level: 'bad', title: `${name(l.index)} has a broken signature`, detail: 'It says it signed itself, but the signature is not valid. The file is damaged or was changed.' });
  }
  const top = links[links.length - 1], topCert = certs[top.index];
  if (top.sig === 'self') {
    if (order.length > 1) f.push({ level: 'info', title: 'The root certificate is included', detail: `${name(top.index)} is a root. It isn't needed — devices already have their own copy — and only makes connections slightly slower. You can leave it out.` });
    else f.push({ level: 'warn', title: 'Self-signed certificate', detail: 'Nobody vouches for it, so browsers will warn unless it is installed on each device by hand. Fine for internal testing, not for public websites.' });
  } else if (top.sig === 'missing') {
    if (order.length === 1 && !topCert.ca) {
      f.push({ level: 'warn', title: 'Intermediate certificate missing', detail: `Only the website certificate is here. Servers must also send the intermediate certificate from "${topCert.issuer.cn}", or some phones and computers will show errors. Your certificate provider supplies it, often as "chain" or "CA bundle".` });
    } else {
      f.push({ level: 'ok', title: `Chain ends at an intermediate issued by "${topCert.issuer.cn}"`, detail: 'That is normal: it should be a root certificate devices already trust.' });
    }
  }
  if (order.length > 1 && links.every(l => l.sig === 'ok' || (l.sig === 'self' && l.selfSig === 'ok') || l.sig === 'missing'))
    f.push({ level: 'ok', title: 'Every certificate is signed by the next one' });
  if (links.some(l => l.sig === 'unsupported')) f.push({ level: 'info', title: 'Some signatures could not be checked here', detail: 'This browser doesn\'t support that signature type. The names and key IDs still match.' });
  for (const u of unrelated) f.push({ level: 'warn', title: `${name(u)} doesn't belong to this chain`, detail: 'It is not the issuer of any certificate here. Remove it, or check you pasted the right files.' });
  return { order, links, unrelated, inOrder, findings: f };
}

// ── Domain coverage ──────────────────────────────────────────────────────────────────────

/** One way of writing an address: 2001:DB8:0:0:0:0:0:1 is 2001:db8::1. */
const ip = (s: string) => { try { return new URL(`http://${s.includes(':') ? `[${s}]` : s}`).hostname; } catch { return s.toLowerCase(); } };

export interface Coverage { ok: boolean; by?: string; note: string }

export function covers(c: Cert, input: string): Coverage {
  let host = input.trim().toLowerCase();
  try { if (/^[a-z]+:\/\//.test(host)) host = new URL(host).hostname; } catch { /* use as typed */ }
  host = host.replace(/^\[([^\]]*)\](?::\d+)?$/, '$1').replace(/\.$/, '');
  // An IPv6 address is full of colons; only a single one starts a port.
  if (/^[^:]*:\d+$/.test(host)) host = host.replace(/:\d+$/, '');
  if (!host) return { ok: false, note: '' };
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  const dns = c.san.filter(s => s.type === 'DNS').map(s => s.value.toLowerCase());
  if (isIp) {
    const hit = c.san.find(s => s.type === 'IP' && ip(s.value) === ip(host));
    return hit ? { ok: true, by: hit.value, note: `Covered by the IP address ${hit.value}.` } : { ok: false, note: `${host} is not listed. IP addresses must be listed exactly.` };
  }
  for (const d of dns) {
    if (d === host) return { ok: true, by: d, note: `Covered: ${d} is listed.` };
    if (d.startsWith('*.')) {
      const base = d.slice(2), hl = host.split('.');
      if (hl.length === base.split('.').length + 1 && hl.slice(1).join('.') === base && hl[0])
        return { ok: true, by: d, note: `Covered by the wildcard ${d}.` };
    }
  }
  const wild = dns.find(d => d.startsWith('*.') && host.endsWith(d.slice(1)));
  if (wild) return { ok: false, note: `Not covered. ${wild} only covers one level, e.g. "www.${wild.slice(2)}" — not "${host}".` };
  if (dns.some(d => d === '*.' + host)) return { ok: false, note: `Not covered. *.${host} covers names under ${host}, but not ${host} itself.` };
  if (!dns.length && c.subject.cn.toLowerCase() === host) return { ok: false, note: 'Only the Common Name matches, and browsers ignore it. The name must be in the subject alternative names.' };
  return { ok: false, note: `${host} is not in this certificate's list of names.` };
}
