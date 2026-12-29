import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { HandoffService } from '../../../lib/handoff.service';
import { MongoState, type Tab } from './mongo-state';
import { isOnlyObjectIds } from './objectid';
import { ShellTabComponent } from './shell-tab.component';
import { OidTabComponent } from './oid-tab.component';
import { PipelineTabComponent } from './pipeline-tab.component';
import { SqlTabComponent } from './sql-tab.component';
import { ToolHeaderComponent } from '../../tool-header/tool-header.component';

const TABS: { id: Tab; label: string; about: string }[] = [
  { id: 'shell', label: 'Shell → JSON', about: 'Turn mongosh / Compass output into clean JSON, Extended JSON or back' },
  { id: 'oid', label: 'ObjectId', about: 'See when an ObjectId was created, or make one for a date-range query' },
  { id: 'pipeline', label: 'Pipeline', about: 'Format an aggregation pipeline or query and explain it in plain language' },
  { id: 'sql', label: 'SQL → Mongo', about: 'Translate a SQL query into a MongoDB query or Java driver code' },
];

/** Decide which tab handed-over text belongs to. */
export function tabFor(text: string): Tab {
  const t = text.trim();
  if (isOnlyObjectIds(t)) return 'oid';
  if (/^(select|update|delete)\s/i.test(t)) return 'sql';
  if (/^db\s*\.[\s\S]*\.(aggregate|find|findOne|countDocuments|updateMany|deleteMany)\s*\(/.test(t) || /^\[\s*\{\s*["']?\$[a-z]+/i.test(t)) return 'pipeline';
  return 'shell';
}

@Component({
  selector: 'app-mongo-helper',
  imports: [ToolHeaderComponent, MatButtonToggleModule, MatIconModule, MatTooltipModule, ShellTabComponent, OidTabComponent, PipelineTabComponent, SqlTabComponent],
  providers: [MongoState],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './mongo-helper.component.scss',
  templateUrl: './mongo-helper.component.html',
})
export class MongoHelperComponent {
  readonly st = inject(MongoState);
  readonly TABS = TABS;
  readonly about = computed(() => TABS.find(t => t.id === this.st.tab())!.about);

  constructor() {
    inject(HandoffService).receive('/mongo-helper', h => {
      const text = h.text ?? '';
      const tab = (h.mode as Tab | undefined) ?? tabFor(text);
      this.st.tab.set(tab);
      ({ shell: this.st.shellText, oid: this.st.oidText, pipeline: this.st.pipeText, sql: this.st.sqlText })[tab].set(text);
    });
  }
}
