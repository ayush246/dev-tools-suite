import { baseName, formatBytes, today } from './files';
import { formatDay, formatNumber } from './locale';
import { readJson, readText, removeKey, writeJson } from './storage';
import { CATEGORIES, TOOLS, searchTools, toolAt } from './tools';

describe('files', () => {
  it('describes sizes', () => {
    expect([0, 1023, 1024, 200 * 1024, 5 * 1024 ** 2, 3 * 1024 ** 3].map(formatBytes)).toEqual(['0 B', '1023 B', '1.0 KB', '200 KB', '5.0 MB', '3.00 GB']);
  });
  it('drops only the last extension', () => {
    expect(baseName('report.final.pdf')).toBe('report.final');
    expect(baseName('.env')).toBe('file');
  });
  it('writes today as a plain date', () => expect(today()).toMatch(/^\d{4}-\d\d-\d\d$/));
});

describe('locale', () => {
  it('writes days with the month in words, whatever the time zone', () => {
    expect(formatDay('2026-12-22')).toMatch(/22/);
    expect(formatDay('2026-12-22')).toMatch(/Dec/);
    expect(formatDay('')).toBe('');
  });
  it('groups thousands', () => expect(formatNumber(12500)).toBe('12,500'));
});

describe('storage', () => {
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
  it('reads back what was saved', () => { writeJson('k', { a: 1 }); expect(readJson('k', null)).toEqual({ a: 1 }); removeKey('k'); expect(readJson('k', 'none')).toBe('none'); });
  it('falls back when data is damaged', () => { localStorage.setItem('k', '{oops'); expect(readJson('k', [])).toEqual([]); });
  it('never throws when storage is blocked or full', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(readText('k', 'x')).toBe('x');
    expect(writeJson('k', 1)).toBe(false);
  });
});

describe('tools', () => {
  it('gives every tool its own path and icon, and a known category', () => {
    expect(new Set(TOOLS.map(t => t.path)).size).toBe(TOOLS.length);
    expect(TOOLS.filter((t, i) => TOOLS.findIndex(x => x.icon === t.icon) !== i).map(t => t.label)).toEqual([]);
    expect(TOOLS.every(t => CATEGORIES.includes(t.category))).toBe(true);
    expect(toolAt(TOOLS[0].path)).toBe(TOOLS[0]);
  });
  it('finds tools by plain words and small typos', () => {
    expect(searchTools('json formatter')[0].path).toBe('/json-formatter');
    expect(searchTools('pasword').some(t => t.path === '/password-generator')).toBe(true);
    expect(searchTools('reviews')[0].path).toBe('/review-analyser');
  });
});
