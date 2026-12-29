import { signal } from '@angular/core';
import { readJson, writeJson } from '../../../lib/storage';

/** The user's own organisation domains, shared by Link Checker, Suspicious Email Checker and QR Code Checker. */
const KEY = 'app.linkCheck.orgDomains';

function load(): string[] {
  try {
    const v = readJson(KEY, []);
    return Array.isArray(v) ? v.filter((d): d is string => typeof d === 'string').slice(0, 20) : [];
  } catch { return []; }
}

export const orgDomains = signal<string[]>(typeof localStorage === 'undefined' ? [] : load());

/** Tidy "https://www.Example.com/path" → "example.com". Returns '' when it isn't a domain. */
export function cleanDomain(s: string): string {
  const d = s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '').replace(/^.*@/, '');
  return /^[a-z0-9\u00a1-\uffff-]+(\.[a-z0-9\u00a1-\uffff-]+)+$/.test(d) ? d : '';
}

export function setOrgDomains(list: string[]): void {
  const clean = [...new Set(list.map(cleanDomain).filter(Boolean))].slice(0, 20);
  orgDomains.set(clean);
  writeJson(KEY, clean);
}
