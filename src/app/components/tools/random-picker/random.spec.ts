import { below, names, numbers, shuffle, teams } from './random';

describe('Random Picker', () => {
  it('gives every side of a die about the same chance', () => {
    const n = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 12000; i++) n[below(6)]++;
    n.forEach(x => expect(Math.abs(x - 2000)).toBeLessThan(300));
  });
  it('keeps everyone when shuffling and making even teams', () => {
    const list = Array.from({ length: 11 }, (_, i) => 'P' + i);
    expect(shuffle(list).sort()).toEqual([...list].sort());
    const t = teams(list, 'count', 3);
    expect(t.map(x => x.length)).toEqual([4, 4, 3]);
    expect(t.flat().sort()).toEqual([...list].sort());
    expect(teams(list, 'size', 4).length).toBe(3);
    expect(teams(['a', 'b'], 'count', 5).length).toBe(2);
  });
  it('reads names from lines or commas', () => {
    expect(names('Mia, Noah; Emma')).toEqual(['Mia', 'Noah', 'Emma']);
    expect(names('Smith, Mia\n\n Noah ')).toEqual(['Smith, Mia', 'Noah']);
  });
  it('draws different numbers when asked to', () => {
    expect(numbers(1, 49, 49, false)!.sort((a, b) => a - b)).toEqual(Array.from({ length: 49 }, (_, i) => i + 1));
    expect(numbers(1, 5, 6, false)).toBeNull();
    expect(numbers(3, 3, 4, true)).toEqual([3, 3, 3, 3]);
  });
});
