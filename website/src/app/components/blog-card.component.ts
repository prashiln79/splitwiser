import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { BlogSummary } from '../models/blog.model';

@Component({
  selector: 'app-blog-card',
  imports: [RouterLink, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="group flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-200 hover:shadow-md">
      <a [routerLink]="['/blog', post().slug]" class="block aspect-[16/9] overflow-hidden bg-slate-50 border-b border-slate-100">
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
        <div class="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
          <span class="rounded-full bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-700">
            {{ post().category }}
          </span>
          <span aria-hidden="true">·</span>
          <time [attr.datetime]="post().date">{{ post().date | date: 'MMM d, y' }}</time>
          <span aria-hidden="true">·</span>
          <span>{{ post().readingMinutes }} min read</span>
        </div>

        <h3 class="mt-3 text-lg font-bold leading-snug tracking-tight text-slate-900 group-hover:text-blue-700">
          <a [routerLink]="['/blog', post().slug]" class="focus:outline-none">
            {{ post().title }}
          </a>
        </h3>

        <p class="mt-2.5 flex-1 text-sm leading-relaxed text-slate-600">
          {{ post().description }}
        </p>

        <div class="mt-5 pt-3 border-t border-slate-100">
          <a
            [routerLink]="['/blog', post().slug]"
            class="inline-flex items-center gap-1.5 text-sm font-bold text-blue-600 hover:text-blue-700"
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
