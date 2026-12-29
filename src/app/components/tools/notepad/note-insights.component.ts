import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { DocFinding } from './editor';
import type { Note } from './notes-store';
import type { ModelStatus } from './ml/ml-client';
import { SECRET_NET_INFO } from './guard/secret-net.generated';

export interface RelatedNote { note: Note; score: number }

/** Right-hand panel: Paste Guard findings and related notes for the open note. */
@Component({
  selector: 'app-note-insights',
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './note-insights.component.scss',
  templateUrl: './note-insights.component.html',
})
export class NoteInsightsComponent {
  readonly findings = input<DocFinding[]>([]);
  readonly related = input<RelatedNote[]>([]);
  readonly memoryOnly = input(false);
  readonly hasVector = input(false);
  readonly status = input<ModelStatus>({ state: 'idle', progress: 0, backend: '' });

  readonly mask = output<DocFinding>();
  readonly maskAll = output<void>();
  readonly allow = output<DocFinding>();
  readonly reveal = output<DocFinding>();
  readonly open = output<string>();
  readonly makeMemoryOnly = output<void>();

  readonly netAccuracy = `${Math.round(SECRET_NET_INFO.accuracy * 1000) / 10}%`;

  /** Never show a whole secret: the first few characters, then dots. */
  preview(f: DocFinding) {
    const v = f.value.replace(/\s+/g, ' ');
    const show = Math.max(f.keep, Math.min(4, Math.floor(v.length / 4)));
    return v.slice(0, show) + '•'.repeat(Math.min(16, Math.max(4, v.length - show))) + ` (${v.length} chars)`;
  }

  firstLine(n: Note) { return n.text.split('\n').find(l => l.trim())?.slice(0, 80) || 'Untitled'; }
  pct(s: number) { return Math.round(Math.max(0, Math.min(1, (s - 0.3) / 0.5)) * 100); }
  label(s: number) { return s >= 0.6 ? 'very close' : s >= 0.45 ? 'close' : 'somewhat'; }
}
