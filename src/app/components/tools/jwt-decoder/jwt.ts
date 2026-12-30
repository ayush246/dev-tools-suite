/**
 * JWT engine (pure, browser-only): finds the token in whatever was pasted, decodes it,
 * explains the claims, lists security findings and verifies signatures with Web Crypto.
 * Keys and secrets are only ever held in memory by the caller.
 */
import { fromBase64, toBase64Url } from '../../../lib/bytes';
import { parseJson, toJson } from '../../../lib/json';

export class JwtError extends Error {}

// ── Finding the token ────────────────────────────────────────────────────────

const JWS = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*/;
const JWE = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

export interface Found { token: string; from: string | null }

/** Pull the token out of "Bearer …", headers, URLs, cookies or a JSON token response. */
export function findToken(raw: string): Found | null {
  const t = raw.trim();
  if (!t) return null;
  let from: string | null = null;
  if (/^authorization\s*:/i.test(t)) from = 'Authorization header';
  else if (/^bearer\s/i.test(t)) from = 'Bearer value';
  else if (/^https?:\/\//i.test(t) || /^[?#]/.test(t)) {
    const m = /[?#&](id_token|access_token|token|jwt|code)=/i.exec(t);
    from = m ? `URL ${m[1]}` : 'URL';
  } else if (/^\s*[{[]/.test(t)) {
    const m = /"(\w*token\w*|jwt)"\s*:\s*"eyJ/i.exec(t);
    from = m ? `JSON "${m[1]}"` : 'JSON';
  } else if (/^cookie\s*:|^[\w.-]+=eyJ/i.test(t)) from = 'Cookie';
  const decoded = /%2E|%2e/.test(t) ? safeDecodeURI(t) : t;
  const m = JWE.exec(decoded) ?? JWS.exec(decoded);
  if (!m) return null;
  if (m[0] === decoded) from = null;
  return { token: m[0], from };
}

function safeDecodeURI(s: string) { try { return decodeURIComponent(s); } catch { return s; } }

// ── Decoding ─────────────────────────────────────────────────────────────────

export function b64urlToBytes(s: string): Uint8Array {
  if (/[^A-Za-z0-9_-]/.test(s.replace(/=+$/, ''))) throw new JwtError('contains characters that are not Base64url');
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (b64.length % 4 === 1) throw new JwtError('has an impossible length — it may be cut off');
  return fromBase64(b64);
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

function partJson(seg: string, name: string): Record<string, unknown> {
  let text: string;
  try { text = utf8.decode(b64urlToBytes(seg)); } catch (e) {
    throw new JwtError(`The ${name} ${e instanceof JwtError ? e.message : 'is not valid Base64url text'}.`);
  }
  let v: unknown;
  try { v = parseJson(text); } catch { throw new JwtError(`The ${name} decodes to text, but it isn't JSON: ${text.slice(0, 80)}`); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new JwtError(`The ${name} must be a JSON object.`);
  return v as Record<string, unknown>;
}

export interface Decoded {
  token: string;
  segments: string[];
  /** JWE tokens are encrypted: only the header can be read. */
  encrypted: boolean;
  header: Record<string, unknown>;
  payload: Record<string, unknown> | null;
  signature: Uint8Array;
}

export function decodeToken(token: string): Decoded {
  const segments = token.split('.');
  if (segments.length === 5) {
    return { token, segments, encrypted: true, header: partJson(segments[0], 'header'), payload: null, signature: new Uint8Array() };
  }
  if (segments.length !== 3) throw new JwtError(`A JWT has 3 parts separated by dots — this has ${segments.length}.`);
  const header = partJson(segments[0], 'header');
  const payload = partJson(segments[1], 'payload');
  let signature: Uint8Array;
  try { signature = b64urlToBytes(segments[2]); } catch (e) { throw new JwtError(`The signature ${(e as Error).message}.`); }
  return { token, segments, encrypted: false, header, payload, signature };
}

// ── Explaining claims ────────────────────────────────────────────────────────

export const TIME_CLAIMS = new Set(['exp', 'nbf', 'iat', 'auth_time', 'updated_at', 'rat']);

const CLAIMS: Record<string, string> = {
  iss: 'Issuer — who created and signed the token',
  sub: 'Subject — the user or app the token is about',
  aud: 'Audience — who the token is meant for',
  exp: 'Expires at',
  nbf: 'Not valid before',
  iat: 'Issued at',
  jti: 'Token ID — unique, used to stop replays',
  name: 'Full name', given_name: 'First name', family_name: 'Last name', nickname: 'Nickname',
  preferred_username: 'Username', email: 'Email', email_verified: 'Email verified', phone_number: 'Phone',
  phone_number_verified: 'Phone verified', picture: 'Profile picture URL', locale: 'Locale', zoneinfo: 'Time zone',
  updated_at: 'Profile last updated',
  nonce: 'Nonce — ties the token to one login request', auth_time: 'User signed in at',
  azp: 'Authorized party — the client that asked for the token', at_hash: 'Access-token hash', c_hash: 'Code hash',
  acr: 'Authentication level', amr: 'How the user signed in (e.g. pwd, mfa)', sid: 'Session ID',
  scope: 'Scopes — what the token allows', scp: 'Scopes — what the token allows', client_id: 'Client (app) ID',
  roles: 'Roles', groups: 'Groups', permissions: 'Permissions', cnf: 'Confirmation key (proof of possession)',
  act: 'Acting party (delegation)', may_act: 'Who may act for the subject', typ: 'Token type', ver: 'Token version',
  // AWS Cognito
  'cognito:username': 'Cognito username', 'cognito:groups': 'Cognito groups', token_use: 'Token use (id or access)',
  event_id: 'Cognito sign-in event', origin_jti: 'Original token ID (Cognito)', username: 'Username',
  // Microsoft Entra / Azure AD
  tid: 'Tenant ID (Azure)', oid: 'Object ID — user in the tenant (Azure)', upn: 'User principal name (Azure)',
  appid: 'App ID (Azure v1)', unique_name: 'Display username (Azure)', idp: 'Identity provider', wids: 'Directory roles (Azure)',
  // Keycloak
  realm_access: 'Realm roles (Keycloak)', resource_access: 'Client roles (Keycloak)', session_state: 'Session state (Keycloak)',
  'allowed-origins': 'Allowed CORS origins (Keycloak)',
};

export const HEADER_INFO: Record<string, string> = {
  alg: 'Signing algorithm', typ: 'Token type', kid: 'Key ID — which key signed it', cty: 'Content type',
  x5t: 'Certificate thumbprint (SHA-1)', 'x5t#S256': 'Certificate thumbprint (SHA-256)', x5c: 'Certificate chain',
  jku: 'URL of the signing keys', x5u: 'URL of the certificate', jwk: 'Embedded public key', crit: 'Must-understand extensions',
  enc: 'Content encryption (JWE)', zip: 'Compression',
};

const ALG_INFO: Record<string, string> = {
  HS256: 'HMAC with SHA-256 — shared secret', HS384: 'HMAC with SHA-384 — shared secret', HS512: 'HMAC with SHA-512 — shared secret',
  RS256: 'RSA signature with SHA-256', RS384: 'RSA signature with SHA-384', RS512: 'RSA signature with SHA-512',
  PS256: 'RSA-PSS with SHA-256', PS384: 'RSA-PSS with SHA-384', PS512: 'RSA-PSS with SHA-512',
  ES256: 'ECDSA P-256 with SHA-256', ES384: 'ECDSA P-384 with SHA-384', ES512: 'ECDSA P-521 with SHA-512',
  EdDSA: 'Ed25519 signature', none: 'Not signed',
  'RSA-OAEP': 'RSA-OAEP key encryption', 'RSA-OAEP-256': 'RSA-OAEP-256 key encryption', dir: 'Direct encryption with a shared key',
  'A256KW': 'AES-256 key wrap', 'ECDH-ES': 'ECDH-ES key agreement',
};

export interface ClaimRow {
  key: string;
  label: string;
  /** Display value (one line). */
  value: string;
  /** Extra line, e.g. relative time or UTC. */
  sub?: string;
  known: boolean;
  time?: number;
}

export function describeAlg(alg: unknown): string {
  return typeof alg === 'string' ? (Object.hasOwn(ALG_INFO, alg) ? ALG_INFO[alg] : 'Unknown algorithm') : 'Missing';
}

export function relative(ms: number, now: number): string {
  const d = ms - now;
  const a = Math.abs(d);
  const s = Math.round(a / 1000);
  const parts: string[] = [];
  if (s >= 60 * 86400) {
    const years = s / (365.25 * 86400);
    const txt = years >= 2 ? `${Math.floor(years)} years` : `${Math.floor(s / (30.44 * 86400))} months`;
    return d >= 0 ? `in ${txt}` : `${txt} ago`;
  }
  const days = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (days) parts.push(`${days}d`);
  if (h) parts.push(`${h}h`);
  if (m && days < 2) parts.push(`${m}m`);
  if (!days && !h && (sec || !parts.length)) parts.push(`${sec}s`);
  const txt = parts.slice(0, 2).join(' ');
  return d >= 0 ? `in ${txt}` : `${txt} ago`;
}

export function duration(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  const n = (v: number, unit: string) => `${v} ${unit}${v === 1 ? '' : 's'}`;
  if (s < 60) return n(s, 'second');
  if (s < 3600) return n(Math.round(s / 60), 'minute');
  if (s < 172800) { const h = s / 3600; return n(+h.toFixed(h < 10 ? 1 : 0), 'hour'); }
  return n(Math.round(s / 86400), 'day');
}

const fmtLocal = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
const fmtUtc = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, '').replace('T', ' ');

function show(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v.join(', ');
  return toJson(v);
}

/** Time claims may be seconds (spec) or, wrongly, milliseconds. */
export function claimMs(v: unknown): number | null {
  if (typeof v !== 'number' || !isFinite(v)) return null;
  const ms = v > 1e11 ? v : v * 1000;
  return Math.abs(ms) <= 8.64e15 ? ms : null; // the last day a date can hold
}

export function claimRows(obj: Record<string, unknown>, now: number, info: Record<string, string> = CLAIMS): ClaimRow[] {
  return Object.entries(obj).map(([key, v]) => {
    const known = Object.hasOwn(info, key);
    const row: ClaimRow = { key, label: known ? info[key] : '', value: show(v), known };
    if (TIME_CLAIMS.has(key)) {
      const ms = claimMs(v);
      if (ms != null) {
        row.time = ms;
        row.value = fmtLocal(ms);
        row.sub = `${relative(ms, now)} · ${fmtUtc(ms)} UTC · ${v}${typeof v === 'number' && v > 1e11 ? ' (milliseconds!)' : ''}`;
      }
    }
    if (key === 'alg' && info === HEADER_INFO) row.sub = describeAlg(v);
    if ((key === 'scope' || key === 'scp') && typeof v === 'string') row.value = v.split(/\s+/).join(', ');
    return row;
  });
}

// ── Status & findings ────────────────────────────────────────────────────────

export type Tone = 'ok' | 'warn' | 'bad' | 'info';

export interface Status { tone: Tone; title: string; detail: string }

export function status(d: Decoded, now: number): Status {
  if (d.encrypted) return { tone: 'info', title: 'Encrypted token (JWE)', detail: 'Only the header can be read without the decryption key.' };
  const p = d.payload!;
  const exp = claimMs(p['exp']), nbf = claimMs(p['nbf']);
  if (nbf != null && nbf > now + 1000) return { tone: 'warn', title: `Not valid yet — starts ${relative(nbf, now)}`, detail: fmtLocal(nbf) };
  if (exp == null) return { tone: 'warn', title: 'Never expires', detail: 'There is no exp claim, so this token works forever unless the server checks something else.' };
  if (exp <= now) return { tone: 'bad', title: `Expired ${relative(exp, now)}`, detail: fmtLocal(exp) };
  if (exp - now < 5 * 60_000) return { tone: 'warn', title: `Expires ${relative(exp, now)}`, detail: fmtLocal(exp) };
  return { tone: 'ok', title: `Valid — expires ${relative(exp, now)}`, detail: fmtLocal(exp) };
}

export interface Finding { tone: Tone; text: string }

const SENSITIVE = /^(pass(word)?|pwd|secret|client_secret|api[_-]?key|private[_-]?key|ssn|aadhaar|pan|card(_?number)?|cvv|pin)$/i;

export function findings(d: Decoded, now: number): Finding[] {
  const out: Finding[] = [];
  const h = d.header;
  const alg = String(h['alg'] ?? '');
  if (!d.encrypted && (alg.toLowerCase() === 'none' || !d.segments[2])) out.push({ tone: 'bad', text: 'Unsigned token — anyone can change it. Servers must reject alg "none".' });
  if (typeof h['jku'] === 'string' || typeof h['x5u'] === 'string') out.push({ tone: 'warn', text: 'The header points to a key URL (jku/x5u). Servers must only use keys from URLs they trust.' });
  if (h['jwk']) out.push({ tone: 'warn', text: 'The header carries its own public key (jwk). Never verify with a key the token brings itself.' });
  if (typeof h['kid'] === 'string' && /\.\.|[/\\'";]/.test(h['kid'])) out.push({ tone: 'warn', text: 'The key ID (kid) contains path or quote characters — a common injection trick.' });
  if (d.encrypted || !d.payload) return out;
  const p = d.payload;
  const exp = claimMs(p['exp']), iat = claimMs(p['iat']), nbf = claimMs(p['nbf']);
  if (exp == null) out.push({ tone: 'warn', text: 'No expiry (exp) — the token never runs out on its own.' });
  if (exp != null && iat != null) {
    const life = exp - iat;
    if (life <= 0) out.push({ tone: 'bad', text: 'Expires before it was issued (exp ≤ iat).' });
    else if (life > 24 * 3600_000) out.push({ tone: 'warn', text: `Long-lived: valid for ${duration(life)} from issue. Access tokens usually last minutes to hours.` });
  }
  if (iat != null && iat > now + 60_000) out.push({ tone: 'warn', text: `Issued in the future (${relative(iat, now)}) — the clocks of this computer and the issuer disagree.` });
  if (nbf != null && exp != null && nbf >= exp) out.push({ tone: 'bad', text: 'Becomes valid only after it expires (nbf ≥ exp).' });
  for (const k of ['exp', 'iat', 'nbf']) if (typeof p[k] === 'number' && (p[k] as number) > 1e11) out.push({ tone: 'warn', text: `"${k}" looks like milliseconds — the standard is seconds, so many libraries will misread it.` });
  if (typeof p['exp'] === 'string' || typeof p['iat'] === 'string') out.push({ tone: 'warn', text: 'Time claims are strings — they should be numbers (seconds).' });
  const secrets = Object.keys(p).filter(k => SENSITIVE.test(k));
  if (secrets.length) out.push({ tone: 'bad', text: `Sensitive-looking claims (${secrets.join(', ')}). The payload is only encoded, not encrypted — anyone with the token can read it.` });
  if (!p['iss']) out.push({ tone: 'info', text: 'No issuer (iss) claim.' });
  if (!p['aud']) out.push({ tone: 'info', text: 'No audience (aud) claim — any service that trusts the issuer would accept it.' });
  return out;
}

// ── Signature verification (Web Crypto) ──────────────────────────────────────

export type KeyKind = 'secret' | 'pem' | 'jwk' | 'jwks' | 'cert';

export interface VerifyResult { ok: boolean; message: string; keyNote?: string; weak?: string }

const HASH: Record<string, string> = { '256': 'SHA-256', '384': 'SHA-384', '512': 'SHA-512' };

export function needsSecret(alg: string) { return /^HS/.test(alg); }

export async function verify(d: Decoded, keyText: string, secretIsBase64: boolean): Promise<VerifyResult> {
  const alg = String(d.header['alg'] ?? '');
  const data = new TextEncoder().encode(`${d.segments[0]}.${d.segments[1]}`);
  const sig = d.signature;
  if (d.encrypted) return { ok: false, message: 'Encrypted tokens (JWE) can\'t be verified here.' };
  if (!alg || alg === 'none') return { ok: false, message: 'This token has no signature to check.' };
  const subtle = crypto.subtle;
  if (!subtle) return { ok: false, message: 'Signature checks need a secure page (https or localhost).' };
  const bits = alg.slice(2);

  if (needsSecret(alg)) {
    if (!HASH[bits]) return { ok: false, message: `Checking ${alg} signatures isn't supported here.` };
    let raw: Uint8Array;
    try { raw = secretIsBase64 ? b64urlToBytes(keyText.trim().replace(/\+/g, '-').replace(/\//g, '_')) : new TextEncoder().encode(keyText); }
    catch { return { ok: false, message: 'The secret is not valid Base64.' }; }
    if (!raw.length) return { ok: false, message: 'Enter the shared secret.' };
    const key = await subtle.importKey('raw', raw as BufferSource, { name: 'HMAC', hash: HASH[bits] }, false, ['verify']);
    const ok = await subtle.verify('HMAC', key, sig as BufferSource, data);
    const minLen = Number(bits) / 8;
    return {
      ok,
      message: ok ? 'Signature is valid — this secret signed the token.' : 'Signature does not match this secret.',
      weak: ok && raw.length < minLen ? `The secret is only ${raw.length} bytes; ${alg} needs at least ${minLen}. Short secrets can be brute-forced.` : undefined,
    };
  }

  const params = algParams(alg);
  if (!params) return { ok: false, message: `Checking ${alg} signatures isn't supported here.` };

  const keys = await importPublicKeys(keyText, alg, params, d.header['kid']);
  if (!keys.keys.length) return { ok: false, message: keys.error ?? 'No usable public key found.' };
  for (const k of keys.keys) {
    try {
      if (await subtle.verify(params.verify, k.key, sig as BufferSource, data)) {
        return { ok: true, message: 'Signature is valid — this public key matches.', keyNote: k.note };
      }
    } catch { /* wrong key type, try next */ }
  }
  return { ok: false, message: keys.keys.length > 1 ? `None of the ${keys.keys.length} keys match the signature.` : 'Signature does not match this public key.', keyNote: keys.keys[0]?.note };
}

interface AlgParams { importAlg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams; verify: AlgorithmIdentifier | RsaPssParams | EcdsaParams; kty: string }

function algParams(alg: string): AlgParams | null {
  const hash = HASH[alg.slice(2)];
  if (/^RS(256|384|512)$/.test(alg)) return { importAlg: { name: 'RSASSA-PKCS1-v1_5', hash }, verify: { name: 'RSASSA-PKCS1-v1_5' }, kty: 'RSA' };
  if (/^PS(256|384|512)$/.test(alg)) return { importAlg: { name: 'RSA-PSS', hash }, verify: { name: 'RSA-PSS', saltLength: Number(alg.slice(2)) / 8 } as RsaPssParams, kty: 'RSA' };
  if (/^ES(256|384|512)$/.test(alg)) {
    const namedCurve = alg === 'ES256' ? 'P-256' : alg === 'ES384' ? 'P-384' : 'P-521';
    return { importAlg: { name: 'ECDSA', namedCurve }, verify: { name: 'ECDSA', hash }, kty: 'EC' };
  }
  if (alg === 'EdDSA' || alg === 'Ed25519') return { importAlg: { name: 'Ed25519' }, verify: { name: 'Ed25519' }, kty: 'OKP' };
  return null;
}

/** What kind of key text is this? */
export function keyKind(text: string): KeyKind | null {
  const t = text.trim();
  if (!t) return null;
  if (/-----BEGIN CERTIFICATE-----/.test(t)) return 'cert';
  if (/-----BEGIN [A-Z ]*KEY-----/.test(t)) return 'pem';
  if (/^\{/.test(t)) { try { const j = JSON.parse(t); return Array.isArray(j.keys) ? 'jwks' : 'jwk'; } catch { return null; } }
  return 'secret';
}

async function importPublicKeys(text: string, alg: string, p: AlgParams, kid: unknown): Promise<{ keys: { key: CryptoKey; note?: string }[]; error?: string }> {
  const t = text.trim();
  if (!t) return { keys: [], error: 'Paste the public key (PEM, certificate, JWK or JWKS).' };
  if (/PRIVATE KEY-----/.test(t)) return { keys: [], error: 'That is a private key. Only the public key is needed — and private keys shouldn\'t be pasted into tools.' };
  const subtle = crypto.subtle;
  const kind = keyKind(t);
  try {
    if (kind === 'jwk' || kind === 'jwks') {
      const j = JSON.parse(t);
      if (kind === 'jwk' && (j.d || j.k)) return { keys: [], error: j.k ? 'That JWK is a shared secret (kty "oct") — paste the secret itself.' : 'That JWK includes a private part ("d"). Only the public key is needed.' };
      let list: JsonWebKey[] = kind === 'jwks' ? j.keys : [j];
      const all = list.length;
      list = list.filter(k => k.kty === p.kty && (!k.alg || k.alg === alg));
      const byKid = typeof kid === 'string' ? list.filter(k => (k as { kid?: string }).kid === kid) : [];
      if (byKid.length) list = byKid;
      else if (typeof kid === 'string' && kind === 'jwks') {
        if (!list.length) return { keys: [], error: `No ${p.kty} key in this set (of ${all}).` };
      }
      const keys = [];
      let problem: unknown;
      for (const k of list) {
        const { d: _d, ...pub } = k as JsonWebKey & { kid?: string };
        void _d;
        // One key of another kind must not spoil the rest of the set.
        let key: CryptoKey;
        try { key = await subtle.importKey('jwk', { ...pub, ext: true, key_ops: ['verify'] }, p.importAlg, false, ['verify']); } catch (e) { problem = e; continue; }
        const kidTxt = (k as { kid?: string }).kid;
        keys.push({ key, note: kidTxt ? `Key "${kidTxt}"${byKid.length ? ' (matched by kid)' : ''}` : undefined });
      }
      if (!keys.length && problem) throw problem;
      if (!keys.length) return { keys: [], error: `No ${p.kty} key${typeof kid === 'string' ? ` with kid "${kid}"` : ''} in this set.` };
      return { keys };
    }
    let der = pemBody(t);
    let note: string | undefined;
    if (kind === 'cert') { der = spkiFromCert(der); note = 'Public key taken from the certificate'; }
    else if (/BEGIN RSA PUBLIC KEY/.test(t)) der = wrapPkcs1(der);
    const key = await subtle.importKey('spki', der as BufferSource, p.importAlg, false, ['verify']);
    return { keys: [{ key, note }] };
  } catch (e) {
    return { keys: [], error: `Couldn't use this key for ${alg}: ${(e as Error).message || 'wrong key type'}.` };
  }
}

function pemBody(pem: string): Uint8Array {
  return fromBase64(pem.replace(/-----(BEGIN|END)[^-]+-----/g, ''));
}

// Minimal DER reading — just enough to take the public key out of an X.509 certificate.
function readTlv(b: Uint8Array, pos: number): { tag: number; start: number; end: number; next: number } {
  const tag = b[pos];
  let len = b[pos + 1];
  let p = pos + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[p++];
  }
  return { tag, start: pos, end: p + len, next: p };
}

function spkiFromCert(der: Uint8Array): Uint8Array {
  const cert = readTlv(der, 0);
  const tbs = readTlv(der, cert.next);
  let p = tbs.next;
  const first = readTlv(der, p);
  if (first.tag === 0xa0) p = first.end; // explicit version
  // serial, signature algorithm, issuer, validity, subject
  for (let i = 0; i < 5; i++) p = readTlv(der, p).end;
  const spki = readTlv(der, p);
  return der.subarray(spki.start, spki.end);
}

function derLen(n: number): number[] {
  if (n < 128) return [n];
  const out: number[] = [];
  while (n) { out.unshift(n & 255); n >>= 8; }
  return [0x80 | out.length, ...out];
}

/** PKCS#1 "RSA PUBLIC KEY" → SubjectPublicKeyInfo. */
function wrapPkcs1(pkcs1: Uint8Array): Uint8Array {
  const algId = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const bitStr = [0x03, ...derLen(pkcs1.length + 1), 0x00, ...pkcs1];
  const body = [...algId, ...bitStr];
  return Uint8Array.from([0x30, ...derLen(body.length), ...body]);
}

// ── Example ──────────────────────────────────────────────────────────────────

export const SAMPLE_SECRET = 'sample-demo-secret-for-docs-only-32b';

function b64url(b: Uint8Array | string): string {
  return toBase64Url(typeof b === 'string' ? new TextEncoder().encode(b) : b);
}

/** HS256 example token, issued now and valid for an hour. */
export async function sampleToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'demo-2026' }));
  const payload = b64url(JSON.stringify({
    iss: 'https://auth.example.com', sub: 'user-24017', aud: 'sample-orders-api', iat: now, nbf: now, exp: now + 3600,
    jti: 'b7c1e2f0-demo', email: 'alex@example.com', name: 'Alex Sample', scope: 'orders:read orders:write', roles: ['editor'],
  }));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SAMPLE_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`)));
  return `${header}.${payload}.${b64url(sig)}`;
}
