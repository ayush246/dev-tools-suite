import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';

/** Choose a column by its heading; -1 stands for `none`. */
@Component({
  selector: 'app-column-select',
  imports: [MatFormFieldModule, MatSelectModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './column-select.component.scss',
  templateUrl: './column-select.component.html',
})
export class ColumnSelectComponent {
  readonly label = input.required<string>();
  readonly heads = input.required<string[]>();
  readonly value = input.required<number>();
  readonly none = input('');
  readonly pick = output<number>();
}
