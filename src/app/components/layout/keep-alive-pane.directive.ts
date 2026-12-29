import { ComponentRef, Directive, OnChanges, OnDestroy, Type, ViewContainerRef, inject, input } from '@angular/core';

/**
 * Mounts a tool component once and keeps it alive.
 *
 * While the pane is hidden its view is detached from change detection, so hidden tools
 * cost nothing per app tick (timers, keystrokes, panel open/close only re-check the visible tool).
 * State is untouched: the component instance stays mounted, it is just not re-rendered
 * until it becomes visible again.
 */
@Directive({ selector: '[appKeepAlivePane]' })
export class KeepAlivePaneDirective implements OnChanges, OnDestroy {
  readonly component = input.required<Type<unknown>>({ alias: 'appKeepAlivePane' });
  readonly active = input(false);

  private vcr = inject(ViewContainerRef);
  private ref?: ComponentRef<unknown>;
  private attached = true;

  ngOnChanges() {
    if (!this.ref) this.ref = this.vcr.createComponent(this.component());
    const cd = this.ref.changeDetectorRef;
    if (this.active() && !this.attached) { cd.reattach(); this.attached = true; }
    else if (!this.active() && this.attached) { cd.detach(); this.attached = false; }
  }

  ngOnDestroy() { this.ref?.destroy(); }
}
