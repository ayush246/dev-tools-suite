/** Synthetic example payload + matching schema (no real data). */
import { toHex } from './wire';

class Writer {
  private out: number[] = [];
  varint(v: number | bigint) {
    let n = BigInt.asUintN(64, BigInt(v));
    do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; this.out.push(b); } while (n);
    return this;
  }
  tag(field: number, wire: number) { return this.varint(field * 8 + wire); }
  uint(field: number, v: number | bigint) { return this.tag(field, 0).varint(v); }
  sint(field: number, v: number) { return this.uint(field, v >= 0 ? v * 2 : -v * 2 - 1); }
  str(field: number, s: string) { return this.bytes(field, new TextEncoder().encode(s)); }
  bytes(field: number, b: Uint8Array | number[]) { this.tag(field, 2).varint(b.length); this.out.push(...b); return this; }
  msg(field: number, w: Writer) { return this.bytes(field, w.done()); }
  double(field: number, v: number) {
    const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true);
    this.tag(field, 1); this.out.push(...b); return this;
  }
  float(field: number, v: number) {
    const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true);
    this.tag(field, 5); this.out.push(...b); return this;
  }
  done() { return Uint8Array.from(this.out); }
}

export function sampleBytes(): Uint8Array {
  const created = new Writer().uint(1, 1797929700).uint(2, 250_000_000);
  const customer = new Writer().str(1, 'Alex Sample').str(2, 'alex@example.com').uint(3, 2);
  const packedItems = new Writer().varint(1204).varint(1205).done();
  return new Writer()
    .str(1, 'ORD-24017')
    .uint(2, 2) // status CONFIRMED
    .msg(3, customer)
    .uint(4, 3) // quantity
    .double(5, 74.95)
    .bytes(6, packedItems)
    .str(7, 'gift-wrap')
    .str(7, 'express')
    .msg(8, created)
    .sint(9, -150)
    .float(10, 4.5)
    .done();
}

export function sampleHex(): string { return toHex(sampleBytes()); }

export const SAMPLE_PROTO = `syntax = "proto3";

package sample.example;

import "google/protobuf/timestamp.proto";

message Order {
  string order_id = 1;
  Status status = 2;
  Customer customer = 3;
  int32 quantity = 4;
  double unit_price = 5;
  repeated int32 item_codes = 6;
  repeated string tags = 7;
  google.protobuf.Timestamp created_at = 8;
  sint32 balance_adjustment = 9;
  float rating = 10;

  enum Status {
    STATUS_UNSPECIFIED = 0;
    PENDING = 1;
    CONFIRMED = 2;
    CANCELLED = 3;
  }
}

message Customer {
  string name = 1;
  string email = 2;
  int32 loyalty_level = 3;
}
`;
