/** Hides personal data and secrets in log text, using the Personal Data Finder and Secrets Finder rules. */
import { findPii, maskText } from '../pii-finder/pii';
import { redact, scanSecrets } from '../secrets-finder/secrets';

/** Addresses inside the VPC or on the machine itself: useful for debugging, not personal. */
const PRIVATE_IP = /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.0\.0\.0|::1$|f[cd][0-9a-f]{2}:)/i;
/** Secrets in links and JSON that have no recognisable shape of their own. */
const PARAM = /([?&](?:access_?token|id_?token|refresh_?token|token|api_?key|key|secret|password|pwd|otp|code|signature|sig|session(?:id)?|auth)=)[^&\s"']+/gi;
const FIELD = /(["']?\b(?:authorization|access_?token|refresh_?token|api_?key|secret|password|passwd|pwd|otp|cvv|session_?id|cookie)["']?\s*:\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:Bearer |Basic )?[^\s,;}"']+)/gi;
/** Links carry @ as %40, which would slip past the email rule. */
const ENCODED_EMAIL = /([\w.+-])[\w.+-]*%40([\w-]+(?:\.[\w-]+)+)/gi;

export function hide(text: string, ch = '•'): string {
  let t = text.replace(PARAM, '$1[HIDDEN]').replace(FIELD, '$1[HIDDEN]');
  t = redact(t, scanSecrets(t).filter(f => !f.value.includes('[HIDDEN')));
  t = t.replace(ENCODED_EMAIL, (_, a, b) => `${a}${ch.repeat(3)}%40${b}`);
  return maskText(t, findPii(t).filter(m => !(m.type === 'ip' && PRIVATE_IP.test(m.value))), ch);
}
