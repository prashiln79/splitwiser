import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-breadcrumbs',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav aria-label="Breadcrumb" class="mb-6 flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-muted)]">
      @for (item of items(); track item.path; let isLast = $last) {
        @if (!isLast) {
          <a [routerLink]="item.path" class="font-medium text-[var(--accent)] hover:underline">
            {{ item.name }}
          </a>
          <span aria-hidden="true" class="opacity-60">/</span>
        } @else {
          <span class="font-semibold text-[var(--text-strong)]" aria-current="page">{{ item.name }}</span>
        }
      }
    </nav>
  `,
})
export class BreadcrumbsComponent {
  readonly items = input.required<readonly BreadcrumbItem[]>();
}
