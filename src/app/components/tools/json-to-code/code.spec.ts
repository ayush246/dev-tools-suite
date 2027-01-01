import { parseJson } from '../../../lib/json';
import { camel, pascal, singular, snake } from './infer';
import { EXAMPLE, LANGS, Lang, write } from './write';

const run = (v: unknown, lang: Lang, style = LANGS.find(l => l.id === lang)!.styles[0]?.id ?? '', root = 'Order') => write(v, { lang, style, root, dates: true });

describe('JSON to Code', () => {
  it('names things', () => {
    expect([pascal('order_id'), camel('Order ID'), snake('orderID'), pascal('2nd-item'), pascal('!!'), camel('HTTPServer')]).toEqual(['OrderId', 'orderId', 'order_id', '_2ndItem', 'Item', 'httpServer']);
    expect(['orders', 'categories', 'boxes', 'address', 'status', 'data', 'dishes'].map(singular)).toEqual(['order', 'category', 'box', 'address', 'status', 'data', 'dish']);
  });
  it('writes TypeScript, with missing and null values', () => {
    expect(run(JSON.parse(EXAMPLE), 'typescript')).toBe(`export interface Order {
  orderId: string;
  createdAt: string;
  deliverOn: string;
  total: number;
  paid: boolean;
  note: null;
  customer: Customer;
  items: Item[];
}

export interface Customer {
  name: string;
  email: string;
  tags: string[];
}

export interface Item {
  sku: string;
  quantity: number;
  price: number;
  "gift-wrap"?: boolean;
}
`);
    expect(run([{ a: 1 }, { a: null }, { a: 'x' }], 'typescript')).toContain('a: string | number | null;');
    expect(run([1, null, 'a'], 'typescript')).toBe('export type Order = (string | number | null)[];\n');
    expect(run([{ a: 1 }], 'typescript', 'type', 'Orders')).toBe('export type Orders = Order[];\n\nexport type Order = {\n  a: number;\n};\n');
    expect(run([{ a: 1 }], 'typescript')).toContain('export type OrderList = Order[];');
  });
  it('writes one class for equal objects, and keeps names apart', () => {
    const t = run({ billing: { city: 'A' }, shipping: { city: 'B' }, a: { item: { x: 1 } }, b: { item: { y: 1 } } }, 'typescript');
    expect(t).toContain('shipping: Billing;');
    expect(t).toContain('export interface Item {');
    expect(t).toContain('export interface BItem {');
    expect(run({ list: { x: 1 } }, 'java')).toContain('record ListItem(');
  });
  it('writes Java', () => {
    const t = run(JSON.parse(EXAMPLE), 'java');
    for (const s of ['import java.util.List;', 'OffsetDateTime createdAt', 'LocalDate deliverOn', 'double total', 'boolean paid', 'Object note', 'List<Item> items', '@JsonProperty("gift-wrap") Boolean giftWrap']) expect(t).toContain(s);
    expect(run({ class: 1 }, 'java')).toContain('@JsonProperty("class") int class_');
    expect(run({ a: 1 }, 'java', 'class')).toContain('@Data\nclass Order {\n    private int a;');
  });
  it('writes C#', () => {
    const t = run(JSON.parse(EXAMPLE), 'csharp');
    for (const s of ['public required string OrderId { get; init; }', 'public required DateOnly DeliverOn', 'public object? Note', 'public bool? GiftWrap', '[JsonPropertyName("gift-wrap")]']) expect(t).toContain(s);
    expect(run({ order: 1 }, 'csharp')).toContain('int Order_');
  });
  it('writes Python, inner classes and needed fields first', () => {
    const t = run(JSON.parse(EXAMPLE), 'python');
    expect(t.indexOf('class Item')).toBeLessThan(t.indexOf('class Order'));
    expect(t).toContain('from datetime import date, datetime');
    expect(t).toContain('gift_wrap: bool | None = None  # "gift-wrap" in the JSON');
    expect(run([{ a: null, b: 1 }, { a: 'x', b: 2 }], 'python')).toMatch(/b: int\n {4}a: str \| None = None/);
    expect(run({ orderId: 1 }, 'python', 'pydantic')).toContain('order_id: int = Field(alias="orderId")');
    expect(run({ date: 'x' }, 'python')).not.toContain('import date');
  });
  it('writes Go and Kotlin', () => {
    const t = run(JSON.parse(EXAMPLE), 'go');
    expect(t).toContain('import "time"');
    expect(t).toMatch(/OrderID +string +`json:"orderId"`/);
    expect(t).toMatch(/GiftWrap +\*bool +`json:"gift-wrap,omitempty"`/);
    expect(run(JSON.parse(EXAMPLE), 'kotlin')).toContain('@SerialName("gift-wrap") val giftWrap: Boolean? = null');
  });
  it('writes JSON Schema', () => {
    const s = JSON.parse(run(JSON.parse(EXAMPLE), 'schema'));
    expect(s.$ref).toBe('#/$defs/Order');
    expect(s.$defs.Item.required).toEqual(['sku', 'quantity', 'price']);
    expect(s.$defs.Order.properties.createdAt).toEqual({ type: 'string', format: 'date-time' });
    expect(JSON.parse(run([{ a: 1 }, { a: null }], 'schema')).$defs.Order.properties.a).toEqual({ type: ['integer', 'null'] });
  });
  it('copes with big numbers and odd input in every language', () => {
    expect(run(parseJson('{"id": 12345678901234567890}'), 'java')).toContain('long id');
    for (const l of LANGS) for (const v of [1, 'a', null, [], {}, [[]], [[{ a: [] }]], { '': 1, ' ': 2, '1': 3, 'é ü': 4 }]) expect(run(v, l.id).trim(), l.id).toBeTruthy();
  });
});
