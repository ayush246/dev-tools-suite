/** Readers and scanners: awkward input that people really paste, with the right answer worked out by hand. */
import { TestBed } from '@angular/core/testing';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import * as XLSX from 'xlsx';
import { decodeEntities } from '../../lib/entities';
import { takeDate } from '../../lib/nl-date';
import { Claimed } from '../../lib/spans';
import { EMPTY, toMarkdown } from './bug-report/report';
import { Cert } from './cert-reader/x509';
import { covers } from './cert-reader/chain';
import { starAllBut } from './data-masker/replace';
import { parseEmail } from './email-check/email-parse';
import { compare, Options } from './excel-match/match';
import { analyse, parse as parseHeaders } from './http-inspector/headers';
import { findPolicies } from './iam-policy/policy';
import { portText, rulesFromLines } from './iam-policy/sg';
import { buildView } from './json-to-table/table';
import { parseTable, sortItems } from './list-tools/lists';
import { cleanJpeg } from './metadata-cleaner/images';
import { parseShell, writeAll } from './mongo-helper/bson';
import { translate } from './mongo-helper/sql';
import { PasswordGeneratorComponent } from './password-generator/password-generator.component';
import { extractSheets } from './pii-finder/extract';
import { findPii } from './pii-finder/pii';
import { decode } from './protobuf-decoder/wire';
import { classifyQr } from './qr-check/qr-content';
import { snippet } from './regex-tester/codegen';
import { scanSecrets } from './secrets-finder/secrets';
import { parseFrame } from './stack-trace/trace';
import { computeDiff, diffSeq } from './text-compare/text-diff';
import { stats } from './word-counter/text-stats';

let seed = 11;
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
const quick = (max: number, run: () => void) => { const t = performance.now(); run(); expect(performance.now() - t).toBeLessThan(max); };

describe('dates in words', () => {
  const at = (s: string, today = '2026-12-29') => takeDate(` ${s} `, today, false);
  it('reads them', () => {
    expect(at('call the day after tomorrow')!.date).toBe('2026-12-31');
    expect(at('call the day after tomorrow')!.rest.trim()).toBe('call');
    expect(at('call tomorrow')!.date).toBe('2026-12-30');
    expect(at('party 29 feb')!.date).toBe('2028-02-29');
    expect(at('pay 3 jan')!.date).toBe('2027-01-03');
    expect(at('pay 31/02')).toBeNull();
  });
});

describe('claimed parts of a text', () => {
  it('agrees with checking every pair', () => {
    for (let k = 0; k < 200; k++) {
      const c = new Claimed<{ start: number; end: number }>(), slow: { start: number; end: number }[] = [];
      for (let r = 0; r < 4; r++) {
        c.next();
        const before = [...slow];
        for (let p = rnd(5); p < 60;) {
          const end = p + 1 + rnd(5), free = !before.some(x => x.start < end && x.end > p);
          expect(c.free(p, end)).toBe(free);
          if (free) { c.add({ start: p, end }); slow.push({ start: p, end }); }
          p = end + rnd(8);
        }
      }
      expect(c.all()).toEqual(slow.sort((a, b) => a.start - b.start));
    }
  });
  it('stays quick with a lot to find', () => {
    const t = Array.from({ length: 20_000 }, (_, i) => `user${i}@example.com`).join('\n');
    quick(4000, () => expect(findPii(t).length).toBeGreaterThanOrEqual(20_000));
  });
  it('survives a token with an impossible date', () => {
    const b = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
    expect(() => scanSecrets(`token = "${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: '1234567', exp: 1e20 })}.c2lnbmF0dXJlc2lnbmF0dXJl"`)).not.toThrow();
  });
});

describe('text in other wrappings', () => {
  it('HTML codes', () => {
    expect(decodeEntities('a &amp; b &#x1F600; &#39;')).toBe("a & b 😀 '");
    expect(() => decodeEntities('&#99999999999; &#xFFFFFFFF;')).not.toThrow();
  });
  it('emails', () => {
    const e = parseEmail(['From: =?utf-8?Q?Caf=C3=A9?= <a@example.com>', 'Subject: =?utf-8?B?w6l0?= =?utf-8?B?w6k=?=', 'Content-Type: text/plain; charset=iso-8859-1', 'Content-Transfer-Encoding: quoted-printable', '', 'na=EFve'].join('\r\n'));
    expect(e.from!.name).toBe('Café');
    expect(e.subject).toBe('été');
    expect(e.text.trim()).toBe('naïve');
  });
  it('code containing code marks in a bug report', () => {
    expect(toMarkdown({ ...EMPTY, title: 't', logs: 'a\n```\nb' }, [], [])).toContain('````\na\n```\nb\n````');
  });
});

describe('lists', () => {
  it('keeps a quoted cell with a line break together', () => {
    expect(parseTable('a,"x\ny",1\nb,z,2').rows).toEqual([['a', 'x\ny', '1'], ['b', 'z', '2']]);
    expect(parseTable('a,"x\nb,z').rows.length).toBe(2);
    quick(1500, () => parseTable(Array.from({ length: 50_000 }, () => 'a,"b').join('\n')));
  });
  it('sorts numbers inside text by size', () => expect(sortItems(['item 10', 'item 9', 'item 1'], 'az')).toEqual(['item 1', 'item 9', 'item 10']));
});

describe('MongoDB', () => {
  const sql = (s: string) => translate(s).shell.replace(/\s+/g, ' ');
  it('translates SQL', () => {
    expect(sql('SELECT DISTINCT city FROM users')).toMatch(/distinct\(|\$group/);
    expect(sql("SELECT city, COUNT(*) AS n FROM users GROUP BY city HAVING COUNT(*) > 5 ORDER BY n DESC")).toMatch(/\$group.*\$match.*\$gt: 5.*\$sort.*n: -1/);
    expect(sql('SELECT TOP 3 name FROM users')).toContain('3');
  });
  it('reads shell output', () => {
    expect(JSON.parse(writeAll(parseShell("{ a: /x\\/y/i, b: 'it\\'s', n: NumberLong('9007199254740993') }").values, 'plain'))).toBeTruthy();
    expect(writeAll(parseShell("{ n: NumberLong('9007199254740993') }").values, 'plain')).toContain('9007199254740993');
  });
});

describe('certificates', () => {
  const cert = { subject: { cn: '' }, san: [{ type: 'DNS', value: '*.example.com' }, { type: 'IP', value: '2001:db8::1' }] } as unknown as Cert;
  it('knows what a name covers', () => {
    expect(covers(cert, 'https://www.example.com/x').ok).toBe(true);
    expect(covers(cert, 'example.com').ok).toBe(false);
    expect(covers(cert, 'a.b.example.com').ok).toBe(false);
    expect(covers(cert, 'www.example.com:8443').ok).toBe(true);
    expect(covers(cert, '[2001:db8::1]:443').ok).toBe(true);
    expect(covers(cert, '2001:0db8:0:0:0:0:0:1').ok).toBe(true);
    expect(covers(cert, '2001:db8::2').ok).toBe(false);
  });
});

describe('AWS', () => {
  it('finds policies inside CloudFormation', () => {
    const s = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: 's3:GetObject', Resource: '*' }] };
    expect(findPolicies({ Resources: { R: { Type: 'AWS::IAM::Role', Properties: { Policies: [{ PolicyName: 'p', PolicyDocument: s }] } } } }).length).toBe(1);
  });
  it('reads plain rule lines', () => {
    const r = rulesFromLines('tcp 22 0.0.0.0/0\nall all 10.0.0.0/8')!;
    expect([r[0].from, r[0].to, r[1].protocol]).toEqual([22, 22, 'all']);
    expect(portText(r[0])).toContain('22');
  });
});

describe('Excel match', () => {
  it('pairs every row of a reference that repeats a thousand times', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ['X1', i + 1]), t = { heads: ['ref', 'amount'], rows, rowNo: rows.map((_, i) => i), types: [] };
    const side = { ref: 0, amount: 1, minus: -1, date: -1 };
    const o: Options = { by: 'ref', loose: true, tolerance: 0, days: 0, sum: false, abs: false };
    const out = compare(t, t, side, side, o);
    expect(out.count.same).toBe(1000);
  });
});

describe('passwords', () => {
  it('always hold every kind that is switched on', () => {
    withGenerator(c => {
      c.length = 4; c.count = 200; c.generate();
      for (const p of c.passwords) {
        const v = p.value;
        expect([/[A-Z]/, /[a-z]/, /\d/, /[^A-Za-z\d]/].every(r => r.test(v))).toBe(true);
      }
    });
  });
});

describe('Protobuf', () => {
  it('reads packed numbers and floats', () => {
    // field 1: packed 1, 300; field 2: float 1.5; field 3: varint 150
    const b = new Uint8Array([0x0a, 3, 1, 0xac, 2, 0x15, 0, 0, 0xc0, 0x3f, 0x18, 0x96, 1]);
    const d = decode(b, [{ start: 0, bodyStart: 0, end: b.length }], { as: { 1: 'packed:uint' }, labels: {} }, null, null);
    const f = d.roots[0].children ?? d.roots;
    const n = (k: number) => (f.length === 3 ? f : d.roots).find(x => x.field === k)!;
    expect(n(1).value.replace(/\s/g, '')).toContain('1,300');
    expect(n(3).value).toContain('150');
    expect(n(2).value).toContain('1.5');
  });
});

describe('HTTP', () => {
  it('reads a strict transport header with parts', () => {
    const m = parseHeaders('HTTP/2 200\nstrict-transport-security: max-age=63072000; includeSubDomains\ncontent-type: text/html').messages[0];
    expect(JSON.stringify(analyse(m))).not.toContain('NaN');
  });
  it('reads curl', () => {
    const m = parseHeaders("curl \\\n  'https://example.com/a' -H 'accept: text/html' -b 'a=1' -d 'x=1'").messages[0];
    expect(JSON.stringify(m)).toMatch(/POST/);
    expect(JSON.stringify(m)).toMatch(/a=1/);
  });
});

describe('small readers', () => {
  it('QR contents with a stray %', () => {
    for (const s of ['tel:%', 'sms:%zz?body=%', 'mailto:a@example.com?subject=50%', 'geo:12', 'WIFI:', 'BEGIN:VCARD\nitem1.TEL:1\nEND:VCARD']) expect(() => classifyQr(s)).not.toThrow();
  });
  it('sentences', () => expect(stats('Pi is 3.14 today. See example.com now.').sentences).toBe(2));
  it('stack frames of a Java module', () => expect(parseFrame('\tat java.base@17.0.2/java.lang.Thread.run(Thread.java:833)')).toMatchObject({ line: 833 }));
  it('hides at least half of a short value', () => {
    for (let n = 1; n < 12; n++) expect(starAllBut('a'.repeat(n)).match(/a/g)?.length ?? 0).toBeLessThanOrEqual(n / 2);
  });
  it('gives "a.b" and b inside a their own columns', () => expect(buildView([{ 'a.b': 1, a: { b: 2 } }], [], true).cols.length).toBe(2));
  it('regex code', () => {
    expect(snippet('java', 'a', 'g', [], 'cost $5 \\').code).toMatch(/\\\\\$5|\$5/);
    expect(snippet('python', `a"'b`, 'g', [], null).code).toContain('b');
  });
  it('a sheet that claims a million rows', () => {
    const ws: XLSX.WorkSheet = { A1: { t: 's', v: 'name' }, A2: { t: 's', v: 'x@example.com' }, '!ref': 'A1:A2' };
    const files = unzipSync(new Uint8Array(XLSX.write({ SheetNames: ['S'], Sheets: { S: ws } }, { type: 'array', bookType: 'xlsx' })));
    const at = 'xl/worksheets/sheet1.xml', xml = strFromU8(files[at]);
    expect(xml).toContain('<dimension ref="A1:A2"/>');
    // A far-off empty cell is what really stretches a sheet.
    files[at] = strToU8(xml.replace('A1:A2', 'A1:Z1048576').replace('</sheetData>', '<row r="1048576"><c r="Z1048576" s="0"/></row></sheetData>'));
    quick(3000, () => expect(JSON.stringify(extractSheets(XLSX as never, zipSync(files)), (k, v) => (k === 'wb' ? undefined : v))).toContain('x@example.com'));
  });
});

describe('photos', () => {
  const pic = (...scan: number[]) => [0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, ...scan, 0xff, 0xd9];
  it('drops what follows the picture, and only that', () => {
    const one = pic(0xff, 0xda, 0, 3, 0, 1, 2, 0xff, 0, 3), two = pic(0xff, 0xda, 0, 3, 0, 1, 0xff, 0xda, 0, 3, 0, 5);
    for (const p of [one, two]) expect([...cleanJpeg(new Uint8Array([...p, ...p, 9, 9]))]).toEqual([...cleanJpeg(new Uint8Array(p))]);
  });
});

describe('comparing long texts', () => {
  it('lines up very different texts and both can be rebuilt', () => {
    const a = Array.from({ length: 9000 }, (_, i) => (i % 2 ? `same ${i}` : `old ${rnd(1e6)}`)), b = a.map((x, i) => (i % 2 ? x : `new ${rnd(1e6)}`));
    let ops: { t: number; a: number; b: number }[] = [];
    quick(3000, () => { ops = diffSeq(a, b).ops; });
    expect(ops.filter(o => o.t !== 2).map(o => a[o.a])).toEqual(a);
    expect(ops.filter(o => o.t !== 1).map(o => b[o.b])).toEqual(b);
    expect(ops.filter(o => o.t === 0).length).toBeGreaterThanOrEqual(4400);
  });
  it('is quick with thousands of long changed lines', () => {
    const line = (k: string) => Array.from({ length: 60 }, () => k + rnd(500)).join(' ');
    const a = Array.from({ length: 1500 }, () => line('a')).join('\n'), b = Array.from({ length: 1500 }, () => line('b')).join('\n');
    quick(5000, () => computeDiff(a, b, { ignoreCase: false, ignoreWhitespace: false, ignoreBlank: false, sortLines: false, granularity: 'word' }));
  });
});

/** The component with the parts it asks Angular for. */
function withGenerator(run: (c: PasswordGeneratorComponent) => void) {
  TestBed.runInInjectionContext(() => run(new PasswordGeneratorComponent()));
}
