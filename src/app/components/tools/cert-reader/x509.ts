/**
 * Read certificates, CSRs, private/public keys and PKCS#7 bundles from PEM text or DER bytes.
 * Pure (no WebCrypto here; see chain.ts for signatures, fingerprints and key derivation).
 */
import { Node, T, parse, bitBytes, bitLength, bits, content, hex, inner, intBytes, intNumber, isCtx, kids, oid, parseDer, raw, str, time } from './asn1';

// ── OID tables ───────────────────────────────────────────────────────────────────────────

const ATTR: Record<string, string> = {
  '2.5.4.3': 'CN', '2.5.4.6': 'C', '2.5.4.7': 'L', '2.5.4.8': 'ST', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.5': 'serialNumber',
  '2.5.4.9': 'street', '2.5.4.17': 'postalCode', '2.5.4.4': 'SN', '2.5.4.42': 'GN', '2.5.4.12': 'title', '2.5.4.15': 'businessCategory',
  '2.5.4.97': 'organizationIdentifier', '1.2.840.113549.1.9.1': 'emailAddress', '0.9.2342.19200300.100.1.25': 'DC', '0.9.2342.19200300.100.1.1': 'UID',
  '1.3.6.1.4.1.311.60.2.1.3': 'jurisdictionC', '1.3.6.1.4.1.311.60.2.1.2': 'jurisdictionST', '1.3.6.1.4.1.311.60.2.1.1': 'jurisdictionL',
};

export interface SigAlg { oid: string; name: string; hash: string | null; weak: boolean; pss?: { hash: string; salt: number } }
const SIG: Record<string, [string, string | null]> = {
  '1.2.840.113549.1.1.4': ['MD5 with RSA', 'MD5'], '1.2.840.113549.1.1.5': ['SHA-1 with RSA', 'SHA-1'],
  '1.2.840.113549.1.1.14': ['SHA-224 with RSA', 'SHA-224'], '1.2.840.113549.1.1.11': ['SHA-256 with RSA', 'SHA-256'],
  '1.2.840.113549.1.1.12': ['SHA-384 with RSA', 'SHA-384'], '1.2.840.113549.1.1.13': ['SHA-512 with RSA', 'SHA-512'],
  '1.2.840.113549.1.1.10': ['RSA-PSS', null],
  '1.2.840.10045.4.1': ['ECDSA with SHA-1', 'SHA-1'], '1.2.840.10045.4.3.1': ['ECDSA with SHA-224', 'SHA-224'],
  '1.2.840.10045.4.3.2': ['ECDSA with SHA-256', 'SHA-256'], '1.2.840.10045.4.3.3': ['ECDSA with SHA-384', 'SHA-384'],
  '1.2.840.10045.4.3.4': ['ECDSA with SHA-512', 'SHA-512'], '1.3.101.112': ['Ed25519', null], '1.3.101.113': ['Ed448', null],
  '1.2.840.10040.4.3': ['DSA with SHA-1', 'SHA-1'], '2.16.840.1.101.3.4.3.2': ['DSA with SHA-256', 'SHA-256'],
};
const HASH_OID: Record<string, string> = {
  '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256', '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512', '2.16.840.1.101.3.4.2.4': 'SHA-224',
};
export const CURVES: Record<string, { name: string; bits: number; webcrypto?: string }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', bits: 256, webcrypto: 'P-256' }, '1.3.132.0.34': { name: 'P-384', bits: 384, webcrypto: 'P-384' },
  '1.3.132.0.35': { name: 'P-521', bits: 521, webcrypto: 'P-521' }, '1.3.132.0.10': { name: 'secp256k1', bits: 256 },
  '1.2.840.10045.3.1.1': { name: 'P-192', bits: 192 }, '1.3.132.0.33': { name: 'P-224', bits: 224 },
  '1.3.36.3.3.2.8.1.1.7': { name: 'brainpoolP256r1', bits: 256 }, '1.3.36.3.3.2.8.1.1.11': { name: 'brainpoolP384r1', bits: 384 },
};
const EXT: Record<string, string> = {
  '2.5.29.17': 'Subject alternative names', '2.5.29.18': 'Issuer alternative names', '2.5.29.15': 'Key usage', '2.5.29.37': 'Extended key usage',
  '2.5.29.19': 'Basic constraints', '2.5.29.14': 'Subject key identifier', '2.5.29.35': 'Authority key identifier', '1.3.6.1.5.5.7.1.1': 'Authority information access',
  '2.5.29.31': 'CRL distribution points', '2.5.29.32': 'Certificate policies', '1.3.6.1.4.1.11129.2.4.2': 'Certificate Transparency (SCTs)',
  '1.3.6.1.4.1.11129.2.4.3': 'Precertificate poison', '2.5.29.30': 'Name constraints', '1.3.6.1.5.5.7.1.24': 'TLS feature (OCSP must-staple)',
  '2.5.29.36': 'Policy constraints', '2.5.29.54': 'Inhibit any policy', '2.5.29.33': 'Policy mappings', '1.3.6.1.4.1.311.21.7': 'Microsoft certificate template',
  '1.3.6.1.4.1.311.21.10': 'Microsoft application policies', '1.3.6.1.4.1.311.20.2': 'Microsoft certificate template name', '1.3.6.1.4.1.311.21.1': 'Microsoft CA version',
  '2.16.840.1.113730.1.1': 'Netscape certificate type', '2.16.840.1.113730.1.13': 'Netscape comment', '1.3.6.1.5.5.7.1.3': 'Qualified certificate statements',
};
const EKU: Record<string, string> = {
  '1.3.6.1.5.5.7.3.1': 'Website (TLS server)', '1.3.6.1.5.5.7.3.2': 'Client login (TLS client)', '1.3.6.1.5.5.7.3.3': 'Code signing',
  '1.3.6.1.5.5.7.3.4': 'Email (S/MIME)', '1.3.6.1.5.5.7.3.8': 'Time stamping', '1.3.6.1.5.5.7.3.9': 'OCSP signing', '2.5.29.37.0': 'Any purpose',
  '1.3.6.1.4.1.311.10.3.12': 'Document signing', '1.3.6.1.4.1.311.20.2.2': 'Smart card logon', '1.3.6.1.5.5.7.3.17': 'IPsec IKE',
  '1.3.6.1.4.1.311.10.3.4': 'Encrypting file system', '1.3.6.1.5.2.3.5': 'Kerberos KDC',
};
const KU = ['Digital signature', 'Non-repudiation', 'Key encipherment', 'Data encipherment', 'Key agreement', 'Sign certificates', 'Sign CRLs', 'Encipher only', 'Decipher only'];
const POLICY: Record<string, string> = {
  '2.23.140.1.1': 'Extended Validation (EV)', '2.23.140.1.2.1': 'Domain Validated (DV)', '2.23.140.1.2.2': 'Organization Validated (OV)',
  '2.23.140.1.2.3': 'Individual Validated (IV)', '2.5.29.32.0': 'Any policy', '1.3.6.1.4.1.44947.1.1.1': "Let's Encrypt (ISRG) domain validation",
  '2.23.140.1.3': 'EV code signing', '2.23.140.1.4.1': 'Code signing',
};
const KEYALG: Record<string, string> = {
  '1.2.840.113549.1.1.1': 'RSA', '1.2.840.113549.1.1.10': 'RSA', '1.2.840.10045.2.1': 'EC', '1.3.101.112': 'Ed25519', '1.3.101.113': 'Ed448',
  '1.3.101.110': 'X25519', '1.3.101.111': 'X448', '1.2.840.10040.4.1': 'DSA',
};

/** OID → readable name, for the ASN.1 dump. */
export const OID_NAMES: Record<string, string> = {
  ...ATTR, ...Object.fromEntries(Object.entries(SIG).map(([k, v]) => [k, v[0]])), ...HASH_OID,
  ...Object.fromEntries(Object.entries(CURVES).map(([k, v]) => [k, v.name])), ...EXT, ...EKU, ...POLICY,
  '1.2.840.113549.1.1.1': 'rsaEncryption', '1.2.840.10045.2.1': 'ecPublicKey', '1.3.6.1.5.5.7.48.1': 'OCSP', '1.3.6.1.5.5.7.48.2': 'CA issuers',
  '1.2.840.113549.1.9.14': 'extensionRequest', '1.2.840.113549.1.9.7': 'challengePassword', '1.2.840.113549.1.7.2': 'signedData', '1.2.840.113549.1.7.1': 'data',
  '1.3.6.1.5.5.7.2.1': 'CPS', '1.3.6.1.5.5.7.2.2': 'User notice',
};

// ── Types ────────────────────────────────────────────────────────────────────────────────

export interface DName { attrs: { key: string; oid: string; value: string }[]; text: string; canon: string; cn: string; raw: Uint8Array }

export interface PubKey {
  type: string;              // RSA, EC, Ed25519, …
  bits: number;
  curve?: string;            // EC curve name
  webcryptoCurve?: string;
  spki: Uint8Array;          // DER SubjectPublicKeyInfo (for WebCrypto import)
  id: string;                // comparable identity: type + key material
  label: string;             // "RSA 2048-bit", "EC P-256"
  exponent?: number;
}

export interface GeneralName { type: 'DNS' | 'IP' | 'Email' | 'URI' | 'Directory' | 'Other'; value: string }
export interface ExtInfo { oid: string; name: string; critical: boolean }

export interface Cert {
  der: Uint8Array; version: number; serial: string; sigAlg: SigAlg; issuer: DName; subject: DName;
  notBefore: Date; notAfter: Date; key: PubKey; tbs: Uint8Array; signature: Uint8Array;
  san: GeneralName[]; keyUsage: string[]; eku: string[]; ca: boolean | null; pathLen: number | null;
  ski: string | null; aki: string | null; ocsp: string[]; caIssuers: string[]; crl: string[];
  policies: { oid: string; name: string }[]; validation: string | null; sct: boolean; mustStaple: boolean; extensions: ExtInfo[];
  selfIssued: boolean; root: Node;
}

export interface Csr {
  der: Uint8Array; subject: DName; key: PubKey; sigAlg: SigAlg; san: GeneralName[]; keyUsage: string[]; eku: string[];
  extensions: ExtInfo[]; info: Uint8Array; signature: Uint8Array; challenge: boolean; root: Node;
}

export interface PrivKey {
  format: 'PKCS#8' | 'PKCS#1' | 'SEC1'; type: string; bits: number; curve?: string;
  /** Public identity if it could be read straight from the key; else derive with chain.resolveKey. */
  id: string | null;
  /** PKCS#8 DER, for WebCrypto derivation when id is null. */
  pkcs8: Uint8Array; webcryptoCurve?: string;
}

export type Item =
  | { kind: 'cert'; source: string; cert: Cert }
  | { kind: 'csr'; source: string; csr: Csr }
  | { kind: 'key'; source: string; key: PrivKey }
  | { kind: 'pub'; source: string; key: PubKey; root: Node }
  | { kind: 'note'; source: string; level: 'warn' | 'info' | 'bad'; title: string; detail: string; commands?: string[] };

// ── Small DER encoder (for wrapping keys into PKCS#8) ───────────────────────────────────

function lenBytes(n: number): number[] {
  if (n < 128) return [n];
  const b: number[] = [];
  while (n > 0) { b.unshift(n & 255); n = Math.floor(n / 256); }
  return [0x80 | b.length, ...b];
}
export function tlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const h = [tag, ...lenBytes(len)];
  const out = new Uint8Array(h.length + len);
  out.set(h); let at = h.length;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
export function oidBytes(o: string): Uint8Array {
  const p = o.split('.').map(Number);
  const out: number[] = [p[0] * 40 + p[1]];
  for (const v of p.slice(2)) {
    const b = [v & 127]; let x = Math.floor(v / 128);
    while (x > 0) { b.unshift((x & 127) | 128); x = Math.floor(x / 128); }
    out.push(...b);
  }
  return tlv(T.OID, new Uint8Array(out));
}

// ── Names, keys, extensions ─────────────────────────────────────────────────────────────

export function readName(n: Node): DName {
  const attrs: DName['attrs'] = [];
  for (const rdn of kids(n)) for (const atv of kids(rdn)) {
    const [o, v] = kids(atv);
    if (!o || !v) continue;
    const id = oid(o);
    attrs.push({ oid: id, key: ATTR[id] ?? id, value: v.cons ? '' : str(v) });
  }
  const text = [...attrs].reverse().map(a => `${a.key}=${a.value}`).join(', ');
  const canon = attrs.map(a => `${a.oid}=${a.value.trim().replace(/\s+/g, ' ').toLowerCase()}`).join('/');
  const cn = attrs.filter(a => a.key === 'CN').pop()?.value ?? attrs.filter(a => a.key === 'O').pop()?.value ?? text;
  return { attrs, text, canon, cn, raw: raw(n).slice() };
}

export function readSpki(n: Node): PubKey {
  const [alg, bs] = kids(n);
  const algOid = oid(kids(alg)[0]);
  const type = KEYALG[algOid] ?? algOid;
  const spki = raw(n).slice();
  if (type === 'RSA') {
    const [mod, exp] = kids(inner(bs));
    const m = intBytes(mod), bitsN = bitLength(m);
    return { type, bits: bitsN, spki, id: `RSA:${hex(m)}:${hex(intBytes(exp))}`, label: `RSA ${bitsN}-bit`, exponent: intNumber(exp) };
  }
  if (type === 'EC') {
    const p = kids(alg)[1];
    const c = p && p.tag === T.OID ? CURVES[oid(p)] : undefined;
    const pt = bitBytes(bs);
    return { type, bits: c?.bits ?? 0, curve: c?.name ?? (p?.tag === T.OID ? oid(p) : 'explicit parameters'), webcryptoCurve: c?.webcrypto,
      spki, id: `EC:${hex(pt)}`, label: `EC ${c?.name ?? 'unknown curve'}` };
  }
  if (type === 'Ed25519' || type === 'Ed448' || type === 'X25519' || type === 'X448') {
    return { type, bits: type.endsWith('25519') ? 256 : 456, spki, id: `${type}:${hex(bitBytes(bs))}`, label: type };
  }
  if (type === 'DSA') {
    const p = kids(kids(alg)[1] ?? ({} as Node))[0];
    const b = p ? bitLength(intBytes(p)) : 0;
    return { type, bits: b, spki, id: `DSA:${hex(bitBytes(bs))}`, label: `DSA ${b}-bit` };
  }
  return { type, bits: 0, spki, id: `${type}:${hex(bitBytes(bs))}`, label: `Unknown key (${algOid})` };
}

export function readSigAlg(n: Node): SigAlg {
  const id = oid(kids(n)[0]);
  const [name, hash] = SIG[id] ?? [id, null];
  const s: SigAlg = { oid: id, name, hash, weak: hash === 'MD5' || hash === 'SHA-1' };
  if (id === '1.2.840.113549.1.1.10') {
    let h = 'SHA-1', salt = 20;
    for (const c of kids(kids(n)[1] ?? ({} as Node))) {
      if (isCtx(c, 0)) h = HASH_OID[oid(kids(kids(c)[0])[0])] ?? h;
      if (isCtx(c, 2)) salt = intNumber(kids(c)[0]);
    }
    s.pss = { hash: h, salt }; s.hash = h; s.name = `RSA-PSS with ${h}`; s.weak = h === 'SHA-1';
  }
  return s;
}

function ip(b: Uint8Array): string {
  if (b.length === 4) return Array.from(b).join('.');
  if (b.length === 16) {
    const g: string[] = [];
    for (let i = 0; i < 16; i += 2) g.push(((b[i] << 8) | b[i + 1]).toString(16));
    return g.join(':').replace(/(^|:)0(:0)+(:|$)/, '::');
  }
  return hex(b, ':');
}

export function readGeneralNames(n: Node): GeneralName[] {
  return kids(n).map(g => {
    const c = content(g), txt = () => new TextDecoder().decode(c);
    switch (g.cls === 2 ? g.tag : -1) {
      case 1: return { type: 'Email', value: txt() } as GeneralName;
      case 2: return { type: 'DNS', value: txt() } as GeneralName;
      case 6: return { type: 'URI', value: txt() } as GeneralName;
      case 7: return { type: 'IP', value: ip(c) } as GeneralName;
      case 4: return { type: 'Directory', value: g.children?.[0] ? readName(g.children[0]).text : '' } as GeneralName;
      case 0: {
        const [o, v] = kids(g);
        const id = o ? oid(o) : '';
        let val = '';
        try { const s = kids(v)[0]; val = s && !s.cons ? str(s) : ''; } catch { /* ignore */ }
        return { type: 'Other', value: id === '1.3.6.1.4.1.311.20.2.3' ? `UPN: ${val}` : `${id}${val ? ': ' + val : ''}` } as GeneralName;
      }
      default: return { type: 'Other', value: hex(c.subarray(0, 32), ':') } as GeneralName;
    }
  });
}

interface ExtParsed {
  san: GeneralName[]; keyUsage: string[]; eku: string[]; ca: boolean | null; pathLen: number | null; ski: string | null; aki: string | null;
  ocsp: string[]; caIssuers: string[]; crl: string[]; policies: { oid: string; name: string }[]; sct: boolean; mustStaple: boolean; list: ExtInfo[];
}

function uris(n: Node, out: string[]) {
  if (n.cls === 2 && n.tag === 6 && !n.cons) out.push(new TextDecoder().decode(content(n)));
  n.children?.forEach(c => uris(c, out));
}

export function readExtensions(list: Node[]): ExtParsed {
  const r: ExtParsed = { san: [], keyUsage: [], eku: [], ca: null, pathLen: null, ski: null, aki: null, ocsp: [], caIssuers: [], crl: [], policies: [], sct: false, mustStaple: false, list: [] };
  for (const e of list) {
    const k = kids(e);
    const id = oid(k[0]);
    const critical = k.length === 3 && k[1].tag === T.BOOL && content(k[1])[0] !== 0;
    r.list.push({ oid: id, name: EXT[id] ?? id, critical });
    let v: Node;
    try { v = inner(k[k.length - 1]); } catch { continue; }
    try {
      switch (id) {
        case '2.5.29.17': r.san = readGeneralNames(v); break;
        case '2.5.29.15': r.keyUsage = bits(v).map((b, i) => b ? KU[i] : '').filter(Boolean); break;
        case '2.5.29.37': r.eku = kids(v).map(o => EKU[oid(o)] ?? oid(o)); break;
        case '2.5.29.19': {
          const c = kids(v);
          r.ca = !!(c[0] && c[0].tag === T.BOOL && content(c[0])[0]);
          const p = c.find(x => x.tag === T.INT);
          r.pathLen = p ? intNumber(p) : null;
          break;
        }
        case '2.5.29.14': r.ski = hex(content(v), ':'); break;
        case '2.5.29.35': { const id0 = kids(v).find(c => isCtx(c, 0)); r.aki = id0 ? hex(content(id0), ':') : null; break; }
        case '1.3.6.1.5.5.7.1.1':
          for (const ad of kids(v)) {
            const [m, loc] = kids(ad), out: string[] = [];
            uris(loc, out);
            (oid(m) === '1.3.6.1.5.5.7.48.1' ? r.ocsp : r.caIssuers).push(...out);
          }
          break;
        case '2.5.29.31': uris(v, r.crl); break;
        case '2.5.29.32': r.policies = kids(v).map(pi => { const o = oid(kids(pi)[0]); return { oid: o, name: POLICY[o] ?? o }; }); break;
        case '1.3.6.1.4.1.11129.2.4.2': r.sct = true; break;
        case '1.3.6.1.5.5.7.1.24': r.mustStaple = kids(v).some(x => x.tag === T.INT && intNumber(x) === 5); break;
      }
    } catch { /* malformed extension: keep listed, skip details */ }
  }
  return r;
}

const validationOf = (p: { oid: string }[]) =>
  p.some(x => x.oid === '2.23.140.1.1') ? 'EV' : p.some(x => x.oid === '2.23.140.1.2.2') ? 'OV' : p.some(x => x.oid === '2.23.140.1.2.3') ? 'IV'
    : p.some(x => x.oid === '2.23.140.1.2.1' || x.oid === '1.3.6.1.4.1.44947.1.1.1') ? 'DV' : null;

// ── Certificate / CSR ────────────────────────────────────────────────────────────────────

export function parseCert(der: Uint8Array): Cert {
  const root = parseDer(der);
  const [tbsN, algN, sigN] = kids(root);
  if (!tbsN || !algN || !sigN || sigN.tag !== T.BIT) throw new Error('Not a certificate');
  const t = kids(tbsN);
  let i = 0, version = 1;
  if (isCtx(t[0], 0)) { version = intNumber(kids(t[0])[0]) + 1; i++; }
  const serialN = t[i++], sigAlgN = t[i++], issuerN = t[i++], validN = t[i++], subjectN = t[i++], spkiN = t[i++];
  if (!serialN || serialN.tag !== T.INT || !validN || kids(validN).length !== 2) throw new Error('Not a certificate');
  const extN = t.slice(i).find(c => isCtx(c, 3));
  const ext = readExtensions(extN ? kids(kids(extN)[0]) : []);
  const issuer = readName(issuerN), subject = readName(subjectN);
  void sigAlgN;
  return {
    der, version, serial: hex(content(serialN), ':'), sigAlg: readSigAlg(algN), issuer, subject,
    notBefore: time(kids(validN)[0]), notAfter: time(kids(validN)[1]), key: readSpki(spkiN),
    tbs: raw(tbsN).slice(), signature: bitBytes(sigN).slice(),
    san: ext.san, keyUsage: ext.keyUsage, eku: ext.eku, ca: ext.ca, pathLen: ext.pathLen, ski: ext.ski, aki: ext.aki,
    ocsp: ext.ocsp, caIssuers: ext.caIssuers, crl: ext.crl, policies: ext.policies, validation: validationOf(ext.policies),
    sct: ext.sct, mustStaple: ext.mustStaple, extensions: ext.list,
    selfIssued: issuer.canon === subject.canon && (!ext.aki || !ext.ski || ext.aki === ext.ski), root,
  };
}

export function parseCsr(der: Uint8Array): Csr {
  const root = parseDer(der);
  const [infoN, algN, sigN] = kids(root);
  const c = kids(infoN);
  if (!c[0] || c[0].tag !== T.INT || !c[1] || c[1].tag !== T.SEQ || !c[2] || !sigN || sigN.tag !== T.BIT) throw new Error('Not a CSR');
  let extNodes: Node[] = [], challenge = false;
  const attrs = c.find(x => isCtx(x, 0));
  for (const a of kids(attrs ?? ({} as Node))) {
    const [o, set] = kids(a);
    const id = oid(o);
    if (id === '1.2.840.113549.1.9.14') extNodes = kids(kids(set)[0]);
    if (id === '1.2.840.113549.1.9.7') challenge = true;
  }
  const ext = readExtensions(extNodes);
  return {
    der, subject: readName(c[1]), key: readSpki(c[2]), sigAlg: readSigAlg(algN), san: ext.san, keyUsage: ext.keyUsage, eku: ext.eku,
    extensions: ext.list, info: raw(infoN).slice(), signature: bitBytes(sigN).slice(), challenge, root,
  };
}

// ── Private keys ─────────────────────────────────────────────────────────────────────────

function rsaFromPkcs1(n: Node): { id: string; bits: number } {
  const c = kids(n);
  const m = intBytes(c[1]);
  return { id: `RSA:${hex(m)}:${hex(intBytes(c[2]))}`, bits: bitLength(m) };
}

export function parsePkcs8(der: Uint8Array): PrivKey {
  const root = parseDer(der);
  const [ver, alg, pk, ...rest] = kids(root);
  if (!ver || ver.tag !== T.INT || !alg || alg.tag !== T.SEQ || !pk || pk.tag !== T.OCTET) throw new Error('Not a PKCS#8 key');
  const algOid = oid(kids(alg)[0]);
  const type = KEYALG[algOid] ?? algOid;
  const pubField = rest.find(x => isCtx(x, 1));
  if (type === 'RSA') { const r = rsaFromPkcs1(inner(pk)); return { format: 'PKCS#8', type, bits: r.bits, id: r.id, pkcs8: der }; }
  if (type === 'EC') {
    const p = kids(alg)[1];
    const curve = p?.tag === T.OID ? CURVES[oid(p)] : undefined;
    const ec = kids(inner(pk));
    const pub = ec.find(x => isCtx(x, 1));
    return { format: 'PKCS#8', type, bits: curve?.bits ?? 0, curve: curve?.name, webcryptoCurve: curve?.webcrypto,
      id: pub ? `EC:${hex(bitBytes(kids(pub)[0]))}` : null, pkcs8: der };
  }
  if (type === 'Ed25519' || type === 'Ed448') {
    // PKCS#8 v2 may carry the public key in [1] (implicit BIT STRING).
    const id = pubField ? `${type}:${hex(content(pubField).subarray(1))}` : null;
    return { format: 'PKCS#8', type, bits: type === 'Ed25519' ? 256 : 456, id, pkcs8: der };
  }
  return { format: 'PKCS#8', type, bits: 0, id: null, pkcs8: der };
}

export function parsePkcs1(der: Uint8Array): PrivKey {
  const root = parseDer(der);
  const c = kids(root);
  if (c.length < 9 || c.some(x => x.tag !== T.INT)) throw new Error('Not an RSA private key');
  const r = rsaFromPkcs1(root);
  // Wrap into PKCS#8 so every key has the same shape.
  const pkcs8 = tlv(0x30, tlv(T.INT, new Uint8Array([0])), tlv(0x30, oidBytes('1.2.840.113549.1.1.1'), new Uint8Array([5, 0])), tlv(T.OCTET, der));
  return { format: 'PKCS#1', type: 'RSA', bits: r.bits, id: r.id, pkcs8 };
}

export function parseSec1(der: Uint8Array, curveHint?: string): PrivKey {
  const root = parseDer(der);
  const c = kids(root);
  if (!c[0] || c[0].tag !== T.INT || intNumber(c[0]) !== 1 || !c[1] || c[1].tag !== T.OCTET) throw new Error('Not an EC private key');
  const pOid = c.find(x => isCtx(x, 0)) ? oid(kids(c.find(x => isCtx(x, 0))!)[0]) : curveHint;
  const curve = pOid ? CURVES[pOid] : undefined;
  const pub = c.find(x => isCtx(x, 1));
  const pkcs8 = tlv(0x30, tlv(T.INT, new Uint8Array([0])),
    tlv(0x30, oidBytes('1.2.840.10045.2.1'), ...(pOid ? [oidBytes(pOid)] : [])), tlv(T.OCTET, der));
  return { format: 'SEC1', type: 'EC', bits: curve?.bits ?? 0, curve: curve?.name, webcryptoCurve: curve?.webcrypto,
    id: pub ? `EC:${hex(bitBytes(kids(pub)[0]))}` : null, pkcs8 };
}

// ── PKCS#7 / PFX detection ───────────────────────────────────────────────────────────────

export function pkcs7Certs(der: Uint8Array): Uint8Array[] {
  const root = parseDer(der);
  const [o, wrapped] = kids(root);
  if (!o || o.tag !== T.OID || oid(o) !== '1.2.840.113549.1.7.2' || !isCtx(wrapped, 0)) throw new Error('Not PKCS#7 signed data');
  const sd = kids(kids(wrapped)[0]);
  const certs = sd.find(x => isCtx(x, 0));
  return kids(certs ?? ({} as Node)).filter(c => c.tag === T.SEQ).map(c => raw(c).slice());
}

function looksPfx(root: Node): boolean {
  const [v, ci] = kids(root);
  return !!v && v.tag === T.INT && intNumber(v) === 3 && !!ci && ci.tag === T.SEQ && kids(ci)[0]?.tag === T.OID && oid(kids(ci)[0]).startsWith('1.2.840.113549.1.7.');
}

// ── Input reading ────────────────────────────────────────────────────────────────────────

const PFX_NOTE = (source: string): Item => ({
  kind: 'note', source, level: 'warn', title: 'This is a .pfx / .p12 file, which is locked with a password',
  detail: 'It bundles the certificate, chain and private key. Split it on your own computer (you will be asked for its password), then paste the certificate file here.',
  commands: ['openssl pkcs12 -in file.pfx -nokeys -out certs.pem', 'openssl pkcs12 -in file.pfx -nocerts -nodes -out key.pem',
    '# On OpenSSL 3 with an older file, add -legacy if you see an "unsupported algorithm" error'],
});
const ENC_KEY_NOTE = (source: string): Item => ({
  kind: 'note', source, level: 'warn', title: 'This private key is protected by a password',
  detail: 'It can\'t be read here. Remove the password on your own computer first (you will be asked for it), then paste the result. Keep the unprotected copy safe and delete it when you are done.',
  commands: ['openssl pkey -in protected.key -out plain.key'],
});

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Identify and read a DER blob (any supported type). */
export function readDer(der: Uint8Array, source: string, labelHint = ''): Item[] {
  const tries: [string, () => Item[]][] = [
    ['cert', () => [{ kind: 'cert', source, cert: parseCert(der) }]],
    ['csr', () => [{ kind: 'csr', source, csr: parseCsr(der) }]],
    ['p7', () => {
      const list = pkcs7Certs(der);
      if (!list.length) return [{ kind: 'note', source, level: 'info', title: 'This PKCS#7 bundle contains no certificates', detail: '' }];
      return list.map((c, i) => ({ kind: 'cert', source: `${source} (#${i + 1})`, cert: parseCert(c) }) as Item);
    }],
    ['pkcs8', () => [{ kind: 'key', source, key: parsePkcs8(der) }]],
    ['pkcs1', () => [{ kind: 'key', source, key: parsePkcs1(der) }]],
    ['sec1', () => [{ kind: 'key', source, key: parseSec1(der) }]],
    ['spki', () => { const r = parseDer(der); const [a, b] = kids(r); if (!a || a.tag !== T.SEQ || !b || b.tag !== T.BIT || kids(r).length !== 2) throw 0; return [{ kind: 'pub', source, key: readSpki(r), root: r }]; }],
  ];
  const order = labelHint.includes('REQUEST') ? ['csr', 'cert'] : labelHint.includes('PKCS7') ? ['p7'] : labelHint === 'RSA PRIVATE KEY' ? ['pkcs1']
    : labelHint === 'EC PRIVATE KEY' ? ['sec1'] : labelHint === 'PRIVATE KEY' ? ['pkcs8'] : labelHint === 'PUBLIC KEY' ? ['spki'] : [];
  const sorted = [...tries].sort((a, b) => (order.includes(a[0]) ? order.indexOf(a[0]) : 99) - (order.includes(b[0]) ? order.indexOf(b[0]) : 99));
  for (const [, f] of sorted) { try { return f(); } catch { /* next */ } }
  try { if (looksPfx(parseDer(der))) return [PFX_NOTE(source)]; } catch { /* not DER */ }
  return [{ kind: 'note', source, level: 'bad', title: "This couldn't be read", detail: 'It is not a certificate, certificate request, key or PKCS#7 bundle, or it is damaged. Make sure you copied the whole block, including the -----BEGIN and -----END lines.' }];
}

/** Read pasted text: any number of PEM blocks, or a bare base64 DER blob. */
export function readText(text: string, source = 'Pasted'): Item[] {
  const items: Item[] = [];
  const re = /-----BEGIN ([A-Z0-9 #]+)-----([\s\S]*?)-----END \1-----/g;
  let m: RegExpExecArray | null, n = 0;
  while ((m = re.exec(text))) {
    n++;
    const label = m[1].trim(), body = m[2];
    const src = `${source} block ${n}`;
    if (label === 'EC PARAMETERS') { n--; continue; }
    if (label === 'ENCRYPTED PRIVATE KEY' || /Proc-Type:\s*4,ENCRYPTED/.test(body)) { items.push(ENC_KEY_NOTE(src)); continue; }
    if (label === 'OPENSSH PRIVATE KEY' || label === 'SSH2 ENCRYPTED PRIVATE KEY') {
      items.push({ kind: 'note', source: src, level: 'info', title: 'This is an SSH key', detail: 'SSH keys are for logging in to servers, not for website certificates, so there is nothing to check here.' });
      continue;
    }
    let der: Uint8Array;
    try { der = fromBase64(body.replace(/^[A-Za-z-]+:.*$/gm, '')); }
    catch { items.push({ kind: 'note', source: src, level: 'bad', title: 'Damaged block', detail: `The ${label} block isn't valid base64. Copy it again.` }); continue; }
    // TRUSTED CERTIFICATE has OpenSSL trust settings after the certificate: read just the first element.
    if (label === 'TRUSTED CERTIFICATE') { try { der = der.slice(0, parse(der).end); } catch { /* readDer reports it */ } }
    items.push(...readDer(der, src, label));
  }
  if (!n && text.trim()) {
    const compact = text.replace(/\s+/g, '');
    if (/^[A-Za-z0-9+/=]{40,}$/.test(compact)) {
      try { return readDer(fromBase64(compact), source); } catch { /* fall through */ }
    }
    items.push({ kind: 'note', source, level: 'bad', title: 'No certificate found', detail: 'Paste text that starts with -----BEGIN CERTIFICATE----- (or CERTIFICATE REQUEST, PRIVATE KEY, PKCS7), or drop a .crt, .cer, .pem, .der, .csr, .key or .p7b file.' });
  }
  return items;
}

/** Read a dropped file: PEM text or binary DER. */
export function readFile(name: string, bytes: Uint8Array): Item[] {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (/\.(pfx|p12)$/i.test(name)) {
    try { if (looksPfx(parseDer(bytes))) return [PFX_NOTE(name)]; } catch { /* not DER: maybe PEM */ }
  }
  if (head.includes('-----BEGIN')) return readText(new TextDecoder().decode(bytes), name);
  if (bytes[0] === 0x30) return readDer(bytes, name);
  // Base64 DER saved as text without PEM lines.
  if (/^[A-Za-z0-9+/=\s]+$/.test(head)) return readText(new TextDecoder().decode(bytes), name);
  return [{ kind: 'note', source: name, level: 'bad', title: "This file couldn't be read", detail: 'It is not a certificate, request, key or PKCS#7 file.' }];
}

/** PEM-encode a certificate. */
export function toPem(der: Uint8Array, label = 'CERTIFICATE'): string {
  let s = '';
  for (let i = 0; i < der.length; i += 0x8000) s += String.fromCharCode(...der.subarray(i, i + 0x8000));
  return `-----BEGIN ${label}-----\n${(btoa(s).match(/.{1,64}/g) ?? []).join('\n')}\n-----END ${label}-----\n`;
}
