import { describe, expect, it } from 'vitest';
import { TOOLS, toolAt } from '../../lib/tools';
import { parts } from './guide';
import { GUIDES } from './guides';
import { PICTURES } from './pictures';

describe('guides', () => {
  it('has one for every tool', () => {
    expect(GUIDES.map(g => g.path).sort()).toEqual(TOOLS.map(t => t.path).sort());
  });

  it.each(GUIDES.map(g => [g.path, g] as const))('%s is complete', (path, g) => {
    expect(g.steps.length).toBeGreaterThan(1);
    expect(g.options.length).toBeGreaterThan(0);
    expect(g.faq.length).toBeGreaterThan(1);
    expect(g.related.length).toBeGreaterThan(1);
    expect(new Set(g.related).size).toBe(g.related.length);
    for (const r of g.related) { expect(toolAt(r), r).toBeTruthy(); expect(r).not.toBe(path); }
    for (const t of [g.intro, ...g.steps.flatMap(s => [s[0], s[1]]), ...g.options.flat(), ...g.faq.flat()]) expect(parts(t).filter(p => !p.kind).map(p => p.text).join(''), t).not.toMatch(/\*\*|`/);
  });

  // Fails after a step was added or removed: run "npm run docs:pictures".
  it.each(GUIDES.map(g => [g.path, g] as const))('%s has pictures that fit its steps', (path, g) => {
    expect(PICTURES[path], 'no picture').toBeTruthy();
    expect(PICTURES[path].marks.length).toBe(g.steps.length);
    expect(PICTURES[path].marks.some(Boolean)).toBe(true);
  });

  it('splits bold and code', () => {
    expect(parts('Press **Go** or `x`.')).toEqual([{ text: 'Press ', kind: '' }, { text: 'Go', kind: 'b' }, { text: ' or ', kind: '' }, { text: 'x', kind: 'code' }, { text: '.', kind: '' }]);
  });
});
