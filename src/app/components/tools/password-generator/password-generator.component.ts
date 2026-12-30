import { Component, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSliderModule } from '@angular/material/slider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';
import { below } from '../random-picker/random';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const SYMBOLS = '!@#$%^&*()_+-=[]{}|;:,.<>?';
const SIMILAR_RE = /[0O1lI]/g;
const AMBIGUOUS_RE = /[{}[\]()/\\'"`;]/g;

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

interface PasswordEntry { value: string; hidden: boolean; }

@Component({
    selector: 'app-password-generator',
    imports: [ToolHeaderComponent, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatSlideToggleModule, MatSliderModule, MatTooltipModule],
    styleUrl: './password-generator.component.scss',
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './password-generator.component.html'
})
export class PasswordGeneratorComponent {

  length = 16;
  count = 5;
  exclSimilar = false;
  exclAmbiguous = false;
  customExclude = '';
  private readonly clip = injectCopy();
  readonly copiedKey = this.clip.what;

  charFlags: Record<string, boolean> = { upper: true, lower: true, digits: true, symbols: true };

  readonly charOpts = [
    { key: 'upper',   label: 'Uppercase letters', sample: 'A B C ... Z' },
    { key: 'lower',   label: 'Lowercase letters', sample: 'a b c ... z' },
    { key: 'digits',  label: 'Digits',            sample: '0 1 2 ... 9' },
    { key: 'symbols', label: 'Symbols',            sample: '! @ # $ % ^ & *' },
  ];

  passwords: PasswordEntry[] = [];

  get charsetStr(): string {
    let c = '';
    if (this.charFlags['upper'])   c += UPPER;
    if (this.charFlags['lower'])   c += LOWER;
    if (this.charFlags['digits'])  c += DIGITS;
    if (this.charFlags['symbols']) c += SYMBOLS;
    if (this.exclSimilar)   c = c.replace(SIMILAR_RE, '');
    if (this.exclAmbiguous) c = c.replace(AMBIGUOUS_RE, '');
    for (const ch of this.customExclude) {
      c = c.replace(new RegExp(escapeRe(ch), 'g'), '');
    }
    return [...new Set(c)].join('');
  }

  get charsetSize(): number { return this.charsetStr.length; }

  get entropy(): number {
    return this.charsetSize > 0 ? Math.log2(this.charsetSize) * this.length : 0;
  }

  get strength(): { label: string; color: string } {
    const e = this.entropy;
    if (e < 40)  return { label: 'Very Weak', color: 'var(--mat-sys-error)' };
    if (e < 60)  return { label: 'Weak',      color: 'var(--app-orange-ink)' };
    if (e < 80)  return { label: 'Fair',      color: 'var(--app-warn-ink)' };
    if (e < 120) return { label: 'Strong',    color: 'var(--app-green-ink)' };
    return { label: 'Very Strong', color: 'var(--app-data-teal)' };
  }

  get strengthPct(): number { return Math.min(100, (this.entropy / 128) * 100); }

  generate() {
    const cs = this.charsetStr;
    if (cs.length === 0) { this.passwords = []; return; }
    this.passwords = Array.from({ length: this.count }, () => ({
      value: this.genOne(cs),
      hidden: false,
    }));
  }

  private genOne(cs: string): string {
    const make = () => Array.from({ length: this.length }, () => cs[below(cs.length)]).join('');
    // Every kind that is switched on must appear. Drawing again keeps all the allowed passwords equally likely.
    const kinds = [UPPER, LOWER, DIGITS, SYMBOLS].map(k => [...k].filter(c => cs.includes(c))).filter(k => k.length);
    for (let i = 0; i < 1000; i++) { const p = make(); if (kinds.every(k => k.some(c => p.includes(c)))) return p; }
    return make();
  }

  toggleOpt(key: string) { this.charFlags[key] = !this.charFlags[key]; this.generate(); }

  async copyOne(value: string, i: number) {
    await this.clip.copy(value, 'p' + i);
  }

  async copyAll() {
    await this.clip.copy(this.passwords.map(p => p.value).join('\n'), 'all');
  }

}
