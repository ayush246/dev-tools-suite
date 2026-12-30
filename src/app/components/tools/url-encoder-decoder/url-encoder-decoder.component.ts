import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { HandoffService } from '../../../lib/handoff.service';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

@Component({
    selector: 'app-url-encoder-decoder',
    imports: [ToolHeaderComponent, MatButtonModule, MatButtonToggleModule, MatIconModule],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './url-encoder-decoder.component.scss',
    templateUrl: './url-encoder-decoder.component.html'
})
export class UrlEncoderDecoderComponent {
  constructor() {
    inject(HandoffService).receive('/url-encoder-decoder', h => { this.mode = h.mode === 'encode' ? 'encode' : 'decode'; this.handleInput(h.text ?? ''); });
  }


  mode: 'encode' | 'decode' = 'decode';
  input = '';
  output = '';
  error = '';
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  handleInput(val: string) {
    this.input = val;
    this.process(val, this.mode);
  }

  process(val: string, m: typeof this.mode) {
    if (!val.trim()) { this.output = ''; this.error = ''; return; }
    try {
      this.output = m === 'encode' ? encodeURIComponent(val) : decodeURIComponent(val);
      this.error = '';
    } catch {
      this.output = '';
      this.error = m === 'encode' ? 'This text has a broken character that cannot be encoded.' : 'This is not valid encoded text. Check for a % that is not followed by two hex digits.';
    }
  }

  switchMode(m: 'encode' | 'decode') {
    this.mode = m;
    this.process(this.input, m);
  }

  clearAll() { this.input = ''; this.output = ''; this.error = ''; }

  async copyOutput() {
    await this.clip.copy(this.output);
  }

  selectAll(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
      e.preventDefault();
      (e.target as HTMLTextAreaElement).select();
    }
  }




}
