import { Component, ChangeDetectionStrategy } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { injectCopy } from '../../../lib/clipboard.service';

@Component({
    selector: 'app-uuid-generator',
    imports: [ToolHeaderComponent, FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './uuid-generator.component.scss',
    templateUrl: './uuid-generator.component.html'
})
export class UuidGeneratorComponent {

  uuids: string[] = [];
  count = 10;
  private readonly clip = injectCopy();
  readonly copied = this.clip.what;

  generateOne() { this.uuids = [crypto.randomUUID()]; }

  generateBulk() {
    const n = Math.max(1, Math.min(10000, this.count || 10));
    this.uuids = Array.from({ length: n }, () => crypto.randomUUID());
  }

  async copyOne(uuid: string) {
    await this.clip.copy(uuid, uuid);
  }

  async copyAll() {
    await this.clip.copy(this.uuids.join('\n'), 'all');
  }

  clear() { this.uuids = []; }

}
