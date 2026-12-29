import { ChangeDetectionStrategy, Component, booleanAttribute, ElementRef, OnDestroy, OnInit, inject, input, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/**
 * Makes the element around it accept dropped files, and covers it with `message` while something
 * is held over it. The element needs `position: relative`.
 *
 *   <app-drop-zone message="Drop a PDF to open it" (files)="open($event[0])" />
 */
@Component({
  selector: 'app-drop-zone',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './drop-zone.component.html',
  styleUrl: './drop-zone.component.scss',
})
export class DropZoneComponent implements OnInit, OnDestroy {
  readonly message = input('Drop to open');
  readonly icon = input('upload_file');
  /** One line, for small areas such as a search box. */
  readonly compact = input(false, { transform: booleanAttribute });
  /** The dropped files; never empty. */
  readonly files = output<File[]>();
  /** The raw event, for tools that read folders. Emitted just before `files`. */
  readonly dropped = output<DragEvent>();
  protected readonly over = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly stop = new AbortController();

  ngOnInit() {
    const area = this.host.parentElement!, signal = this.stop.signal;
    const on = (type: 'dragover' | 'dragleave' | 'drop', f: (e: DragEvent) => void) => area.addEventListener(type, f, { signal });
    // Capture, so a smaller drop box inside that handles the file itself still clears the cover.
    area.addEventListener('drop', () => this.over.set(false), { signal, capture: true });
    on('dragover', e => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.over.set(true);
    });
    // Moving onto a child also fires dragleave; only leaving the whole area counts.
    on('dragleave', e => { if (!(e.relatedTarget instanceof Node && area.contains(e.relatedTarget))) this.over.set(false); });
    on('drop', e => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      this.dropped.emit(e);
      const files = Array.from(e.dataTransfer.files);
      if (files.length) this.files.emit(files);
    });
  }

  ngOnDestroy() { this.stop.abort(); }
}
