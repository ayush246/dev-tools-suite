import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import type { Why } from './pdf-lock';

/** A small window that asks for the password of a PDF. Call ask() from the tool. */
@Component({
  selector: 'app-password-ask',
  imports: [MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './password-ask.component.scss',
  templateUrl: './password-ask.component.html',
})
export class PasswordAskComponent implements OnDestroy {
  readonly q = signal<{ name: string; why: Why } | null>(null);
  readonly shown = signal(false);
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private answer: ((password: string | null) => void) | null = null;

  ask(name: string, why: Why): Promise<string | null> {
    this.answer?.(null);
    this.q.set({ name, why });
    setTimeout(() => { const el = this.box()?.nativeElement; el?.focus(); el?.select(); }, 50);
    return new Promise(ok => { this.answer = ok; });
  }
  done(password: string | null) {
    if (password === '') return;
    const answer = this.answer;
    this.answer = null; this.q.set(null); this.shown.set(false);
    answer?.(password);
  }
  ngOnDestroy() { this.answer?.(null); }
}
