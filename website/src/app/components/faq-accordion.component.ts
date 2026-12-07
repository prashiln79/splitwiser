import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import type { BlogFaq } from '../models/blog.model';

@Component({
  selector: 'app-faq-accordion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="divide-y divide-[var(--border)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
      @for (faq of faqs(); track faq.question; let idx = $index) {
        <div class="px-6 py-5">
          <button
            type="button"
            (click)="toggle(idx)"
            [attr.aria-expanded]="openIndex() === idx"
            [attr.aria-controls]="'faq-panel-' + idx"
            class="flex w-full items-start justify-between gap-4 text-left"
          >
            <span class="text-base font-bold text-[var(--text-strong)] sm:text-lg">{{ faq.question }}</span>
            <span
              class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-transform"
              [class.rotate-45]="openIndex() === idx"
              [class.bg-[var(--accent-soft)]]="openIndex() === idx"
              [class.text-[var(--accent)]]="openIndex() === idx"
              [class.bg-[var(--surface-subtle)]]="openIndex() !== idx"
              [class.text-[var(--text-muted)]]="openIndex() !== idx"
              aria-hidden="true"
            >
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
              </svg>
            </span>
          </button>
          <div
            [id]="'faq-panel-' + idx"
            [class.hidden]="openIndex() !== idx"
            class="mt-3 pr-8 text-sm leading-relaxed text-[var(--text)] sm:text-base"
          >
            {{ faq.answer }}
          </div>
        </div>
      }
    </div>
  `,
})
export class FaqAccordionComponent {
  readonly faqs = input.required<readonly BlogFaq[]>();
  readonly openIndex = signal<number | null>(0);

  toggle(idx: number): void {
    this.openIndex.update((current) => (current === idx ? null : idx));
  }
}
