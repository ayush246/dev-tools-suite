import { Pipe, PipeTransform } from '@angular/core';
import { formatNumber } from '../../../lib/locale';

/** 12500 → "12,500", written the way of the person's own country. */
@Pipe({ name: 'num' })
export class NumPipe implements PipeTransform {
  transform(n: number): string { return formatNumber(n); }
}
