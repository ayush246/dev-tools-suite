import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { MatIconModule } from '@angular/material/icon';

/**
 * "Nothing leaves your computer" badge, shown in the app bar on every page.
 * Click it for a plain-language explanation. Keep the wording true: if a tool ever sends data
 * anywhere, this badge must change.
 */
@Component({
  selector: 'app-privacy-badge',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './privacy-badge.component.scss',
  templateUrl: './privacy-badge.component.html',
})
export class PrivacyBadgeComponent {
  readonly open = signal(false);
  readonly positions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 8 },
    { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: 8 },
  ];
}
