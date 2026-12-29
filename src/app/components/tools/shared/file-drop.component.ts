import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

/** The dashed "drop a file here" box. Anything projected sits under the button. */
@Component({
  selector: 'app-file-drop',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.on]': 'over()', '(dragover)': 'over.set(true); $event.preventDefault()', '(dragleave)': 'over.set(false)', '(drop)': 'drop($event)' },
  styleUrl: './file-drop.component.scss',
  templateUrl: './file-drop.component.html',
})
export class FileDropComponent {
  readonly icon = input('upload_file');
  readonly heading = input.required<string>();
  readonly hint = input('');
  readonly action = input('Choose a file');
  readonly accept = input('');
  readonly busy = input(false);
  readonly error = input('');
  readonly file = output<File>();
  readonly over = signal(false);

  picked(el: HTMLInputElement) { const f = el.files?.[0]; el.value = ''; if (f) this.file.emit(f); }
  drop(e: DragEvent) { e.preventDefault(); e.stopPropagation(); this.over.set(false); const f = e.dataTransfer?.files[0]; if (f && !this.busy()) this.file.emit(f); }
}
