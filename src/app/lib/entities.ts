const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', zwnj: '', zwj: '', shy: '' };
const ACCENTS: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a', caron: '\u030c' };
/** &amp; &#233; &eacute; and so on, as the characters they stand for. Anything unknown stays as it is. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    }
    const low = e.toLowerCase();
    if (Object.hasOwn(ENTITIES, low)) return ENTITIES[low];
    // é is &eacute;, Ü is &Uuml; and so on.
    const a = /^([a-z])(grave|acute|circ|tilde|uml|cedil|ring|caron)$/i.exec(e);
    return a ? (a[1] + ACCENTS[a[2].toLowerCase()]).normalize('NFC') : m;
  });
}
