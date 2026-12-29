/** Shared user-agent decoding (ua-parser-js v1, MIT). */
import UAParser from 'ua-parser-js';

export interface UaInfo { browser: string; engine: string; os: string; device: string; summary: string; }

export function parseUa(ua: string): UaInfo {
  const r = new UAParser(ua).getResult();
  const browser = [r.browser.name, r.browser.version].filter(Boolean).join(' ');
  const engine = [r.engine.name, r.engine.version].filter(Boolean).join(' ');
  const os = [r.os.name, r.os.version].filter(Boolean).join(' ');
  const device = r.device.type
    ? [r.device.vendor, r.device.model, `(${r.device.type})`].filter(Boolean).join(' ')
    : 'Desktop';
  const bot = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python|postman|okhttp|axios|java\//i.test(ua);
  const summary = browser || os
    ? `${browser || 'Unknown browser'} on ${os || 'unknown OS'}${r.device.type ? ` · ${device}` : ''}`
    : bot ? 'Script, bot or HTTP client' : 'Unrecognised client';
  return { browser: browser || '—', engine: engine || '—', os: os || '—', device, summary: bot && !browser ? `${summary} (${ua.split(/[\s/]/)[0]})` : summary };
}
