import { Options, compact, detect, run } from './format';
import { fromXml, tidyXml, toXml } from './xml';

const O: Options = { indent: 2, dialect: 'sql', upper: true };

describe('Code Formatter', () => {
  it('recognises what was pasted', () => {
    const cases: [string, string | null][] = [
      ['{"a":1}', 'json'], ['[1,2', 'json'], ['<?xml version="1.0"?><a/>', 'xml'], ['<order id="1"><x/></order>', 'xml'], ['<div class="a"><p>x</p></div>', 'html'], ['<!doctype html><html></html>', 'html'],
      ['select * from orders where id=1', 'sql'], ['-- all\nSELECT 1', 'sql'], ['.card{color:red;margin:0}', 'css'], ['@media (min-width:1px){a{color:red}}', 'css'], ['name: shop\nitems:\n  - a', 'yaml'],
      ['const a = () => { return 1 }', 'js'], ['Hello there', null], ['If you (the customer) agree, reply to this email.\nThank you', null], ['Dear Mia:\nThank you for the order.\nIt ships today.\nBest, Noah', null], ['Select the blue one', null], ['', null],
    ];
    for (const [text, lang] of cases) expect(detect(text), text).toBe(lang);
  });
  it('tidies every language', async () => {
    expect(await run('{"a":[1,2]}', 'json', 'json', O)).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(await run('select id,total from orders where total>5', 'sql', 'sql', O)).toBe('SELECT\n  id,\n  total\nFROM\n  orders\nWHERE\n  total > 5');
    expect(await run('.a{color:red}', 'css', 'css', O)).toBe('.a {\n  color: red;\n}');
    expect(await run('<div><p>Hi</p></div>', 'html', 'html', O)).toBe('<div><p>Hi</p></div>');
    expect(await run('a:   1\nb:\n    - x', 'yaml', 'yaml', O)).toBe('a: 1\nb:\n  - x');
    expect(await run('const a:number=1', 'js', 'js', O)).toBe('const a: number = 1;');
  });
  it('says which line is wrong', async () => {
    await expect(run('{\n"a":1,\n"b" 2}', 'json', 'json', O)).rejects.toMatchObject({ line: 3 });
    await expect(run('a: 1\nb: [1, 2', 'yaml', 'json', O)).rejects.toHaveProperty('line');
  });
  it('lays out XML without touching text, comments or attributes', () => {
    expect(tidyXml('<a x="1  2"   y=\'>\'><!-- hi --><b>two  words</b><c></c><d/><e>mixed <i>text</i> here</e></a>', '  ')).toBe(
      '<a x="1  2" y=\'>\'>\n  <!-- hi -->\n  <b>two  words</b>\n  <c></c>\n  <d/>\n  <e>mixed <i>text</i> here</e>\n</a>');
    expect(compact('<a>\n  <b>x</b>\n  <c><![CDATA[ 1 < 2 ]]></c>\n</a>', 'xml')).toBe('<a><b>x</b><c><![CDATA[ 1 < 2 ]]></c></a>');
  });
  it('converts between JSON, YAML and XML and back', async () => {
    const data = { order: { '@id': 'ORD-24017', item: [{ name: 'Cup & saucer', qty: '2' }, { name: 'Tea', qty: '1' }], note: '' } };
    const xml = toXml(data, '  ');
    expect(xml).toContain('<order id="ORD-24017">');
    expect(xml).toContain('Cup &amp; saucer');
    expect(fromXml(xml)).toEqual(data);
    expect(JSON.parse(await run(await run(JSON.stringify(data), 'json', 'yaml', O), 'yaml', 'json', O))).toEqual(data);
    expect(toXml([1, 2], '')).toContain('<root>\n<item>1</item>\n<item>2</item>\n</root>');
  });
});
