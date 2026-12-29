import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { TzPanelComponent } from './tz-panel.component';
import { UnitsPanelComponent } from './units-panel.component';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';
import { readText, writeText } from '../../../lib/storage';

type Tab = 'tz' | 'units';
const KEY = 'app.converter.tab';

@Component({
  selector: 'app-converter',
  imports: [ToolHeaderComponent, MatButtonToggleModule, MatIconModule, TzPanelComponent, UnitsPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './converter.component.scss',
  templateUrl: './converter.component.html',
})
export class ConverterComponent {
  readonly tab = signal<Tab>(readText(KEY) === 'units' ? 'units' : 'tz');
  setTab(t: Tab) { this.tab.set(t); writeText(KEY, t); }
}
