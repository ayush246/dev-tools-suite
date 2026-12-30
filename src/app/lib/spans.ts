export interface Span { start: number; end: number }

/**
 * Parts of a text already claimed, for scanners that run one after another over the same text.
 * Each scanner must ask from left to right; that keeps a text with 100,000 matches quick.
 */
export class Claimed<T extends Span> {
  private list: T[] = [];
  private fresh: T[] = [];
  private at = 0;

  /** Call before each scanner. */
  next() {
    if (this.fresh.length) { this.list = [...this.list, ...this.fresh].sort((a, b) => a.start - b.start); this.fresh = []; }
    this.at = 0;
  }
  /** Nothing found by an earlier scanner touches this part. */
  free(start: number, end: number): boolean {
    while (this.at < this.list.length && this.list[this.at].end <= start) this.at++;
    return this.at >= this.list.length || this.list[this.at].start >= end;
  }
  add(x: T) { this.fresh.push(x); }
  /** Everything, in the order of the text. */
  all(): T[] { this.next(); return this.list; }
}
