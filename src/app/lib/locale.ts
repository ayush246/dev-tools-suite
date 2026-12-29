/**
 * How numbers and dates are written: the way of the person's own country when their browser is in
 * English, and plain international English otherwise, so words in dates always match the app's language.
 */
const own = typeof navigator === 'undefined' ? '' : navigator.language;
export const LOCALE = /^en\b/i.test(own) ? own : 'en-GB';

/** 3/4/2026 means March 4th to this person (as in the US), not 3 April. */
export const MONTH_FIRST = new Intl.DateTimeFormat(LOCALE).formatToParts(0)[0].type === 'month';

/** 1234567 → 1,234,567, or 12,34,567 in India. */
export const formatNumber = (n: number, digits?: number) => n.toLocaleString(LOCALE, digits === undefined ? undefined : { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** "2026-12-22" → 22 Dec 2026, with the month in words so day and month can't be mixed up. */
export const formatDay = (iso: string): string =>
  iso ? new Date(iso.slice(0, 10) + 'T00:00:00Z').toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

/** Paper is Letter size where this person lives, and A4 nearly everywhere else. */
export const LETTER = /-(US|CA|MX|PH|CO|CL|VE)$/i.test(own);
