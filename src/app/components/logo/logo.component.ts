import { ChangeDetectionStrategy, Component } from '@angular/core';

/** The mark and name. The mark is the same drawing as public/logo.svg. */
@Component({
  selector: 'app-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './logo.component.html',
  styleUrl: './logo.component.scss',
})
export class LogoComponent {}
