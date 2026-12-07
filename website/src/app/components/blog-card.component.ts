import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BlogSummary } from '../models/blog.model';

@Component({
  selector: 'app-blog-card',
  imports: [RouterLink, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="group flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] transition-all duration-200 hover:-translate-y-0.5 hover:border-[var(--accent)] hover:shadow-md">
      <a [routerLink]="['/blog', post().slug]" class="block aspect-[16/9] overflow-hidden border-b border-[var(--border)] bg-[var(--surface-subtle)]">
        <img
          [src]="post().coverImage"
          [alt]="post().coverAlt"
          width="640"
          height="360"
          loading="lazy"
          decoding="async"
          class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
        />
      </a>
      <div class="flex flex-1 flex-col p-6">
        <div class="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
          <span class="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 font-bold text-[var(--accent)]">
            {{ post().category }}
          </span>
          <span aria-hidden="true">·</span>
          <time [attr.datetime]="post().date">{{ post().date | date: 'MMM d, y' }}</time>
          <span aria-hidden="true">·</span>
          <span>{{ post().readingMinutes }} min read</span>
        </div>

        <h3 class="mt-3 text-lg font-bold leading-snug tracking-tight text-[var(--text-strong)] group-hover:text-[var(--accent)]">
          <a [routerLink]="['/blog', post().slug]" class="focus:outline-none">
            {{ post().title }}
          </a>
        </h3>

        <p class="mt-2.5 flex-1 text-sm leading-relaxed text-[var(--text-muted)]">
          {{ post().description }}
        </p>

        <div class="mt-5 border-t border-[var(--border)] pt-3">
          <a
            [routerLink]="['/blog', post().slug]"
            class="inline-flex items-center gap-1.5 text-sm font-bold text-[var(--accent)] hover:opacity-85"
          >
            <span>Read guide</span>
            <svg class="h-4 w-4 transition-transform group-hover:translate-x-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </a>
        </div>
      </div>
    </article>
  `,
})
export class BlogCardComponent {
  readonly post = input.required<BlogSummary>();
}
