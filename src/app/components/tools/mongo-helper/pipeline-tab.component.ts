import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ParseError } from './bson';
import { PIPELINE_SAMPLE, explain } from './pipeline';
import { MongoState } from './mongo-state';
import { injectCopy } from '../../../lib/clipboard.service';

@Component({
  selector: 'app-mongo-pipeline-tab',
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './pipeline-tab.component.scss',
  templateUrl: './pipeline-tab.component.html',
})
export class PipelineTabComponent {
  readonly st = inject(MongoState);
  readonly sample = PIPELINE_SAMPLE;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;
  readonly view = computed(() => this.st.prefs().pipeView);

  readonly res = computed(() => {
    const t = this.st.pipeText();
    if (!t.trim()) return null;
    try { return { ok: true as const, e: explain(t) }; } catch (e) {
      return { ok: false as const, error: e instanceof ParseError ? `${e.message}${e.line > 1 || e.col > 1 ? ` (line ${e.line}, column ${e.col})` : ''}` : (e as Error).message };
    }
  });

  readonly summary = computed(() => {
    const r = this.res();
    if (!r?.ok) return '';
    const w = r.e.steps.reduce((n, s) => n + s.warnings.length, 0);
    const what = r.e.kind === 'aggregate' ? `${r.e.steps.length} stage${r.e.steps.length === 1 ? '' : 's'}` : r.e.kind === 'find' ? 'find query' : 'filter';
    return `${r.e.collection ? r.e.collection + ' · ' : ''}${what}${w ? ` · ${w} warning${w === 1 ? '' : 's'}` : ' · no warnings'}`;
  });

  async paste() {
    try { const t = await navigator.clipboard.readText(); if (t) this.st.pipeText.set(t); } catch { /* use Ctrl+V */ }
  }

  async copy() {
    const r = this.res();
    if (!r?.ok) return;
    await this.clip.copy(r.e.formatted);
  }
}
