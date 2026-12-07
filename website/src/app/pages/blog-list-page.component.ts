import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BlogCardComponent } from '../components/blog-card.component';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { PlayCtaComponent } from '../components/play-cta.component';
import { buildAbsoluteUrl, buildAssetUrl } from '../data/site.config';
import { BlogService } from '../services/blog.service';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-blog-list-page',
  imports: [FormsModule, BreadcrumbsComponent, BlogCardComponent, PlayCtaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="relative overflow-hidden border-b border-[var(--border)] py-12 sm:py-16">
      <div class="hero-facets-pattern" aria-hidden="true"></div>
      <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <app-breadcrumbs [items]="breadcrumbs" />
        <div class="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div class="max-w-3xl">
            <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Tapit Blog</span>
            <h1 class="mt-2 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-5xl">
              Smart guides for shared expenses &amp; household money
            </h1>
            <p class="mt-4 text-lg leading-relaxed text-[var(--text)]">
              Practical Indian playbooks on splitting bills with friends, flatmates, trips, families, and managing personal budgets without Excel or paywalls.
            </p>
          </div>
          <div class="shrink-0">
            <app-play-cta variant="primary" />
          </div>
        </div>

        <!-- Filter Bar -->
        <div class="mt-8 flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex flex-wrap gap-2" role="group" aria-label="Filter articles by category">
            <button
              type="button"
              (click)="selectedCategory.set('All')"
              class="rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors sm:text-sm"
              [style.background-color]="selectedCategory() === 'All' ? 'var(--accent)' : 'var(--surface-subtle)'"
              [style.color]="selectedCategory() === 'All' ? 'var(--accent-contrast)' : 'var(--text-strong)'"
            >
              All ({{ allPosts.length }})
            </button>
            @for (category of categories; track category) {
              <button
                type="button"
                (click)="selectedCategory.set(category)"
                class="rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors sm:text-sm"
                [style.background-color]="selectedCategory() === category ? 'var(--accent)' : 'var(--surface-subtle)'"
                [style.color]="selectedCategory() === category ? 'var(--accent-contrast)' : 'var(--text-strong)'"
              >
                {{ category }}
              </button>
            }
          </div>

          <div class="relative w-full sm:w-72">
            <label for="blog-search-input" class="sr-only">Search articles</label>
            <input
              id="blog-search-input"
              type="search"
              [ngModel]="searchQuery()"
              (ngModelChange)="searchQuery.set($event)"
              placeholder="Search guides (e.g. trip, rent, UPI)..."
              class="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] py-2 pl-9 pr-3 text-sm text-[var(--text-strong)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:bg-[var(--surface)] focus:outline-none"
            />
            <svg
              class="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--text-muted)]"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
        </div>
      </div>
    </section>

    <section class="py-12 sm:py-16">
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        @if (filteredPosts().length > 0) {
          <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            @for (post of filteredPosts(); track post.slug) {
              <app-blog-card [post]="post" />
            }
          </div>
        } @else {
          <div class="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-10 text-center">
            <p class="text-base font-bold text-[var(--text-strong)]">No articles match "{{ searchQuery() }}"</p>
            <p class="mt-2 text-sm text-[var(--text-muted)]">Try clearing the search query or switching back to All categories.</p>
            <button type="button" (click)="resetFilters()" class="btn-tactile mt-4">
              Show all articles
            </button>
          </div>
        }
      </div>
    </section>
  `,
})
export class BlogListPageComponent {
  private readonly blogService = inject(BlogService);
  private readonly seo = inject(SeoService);

  readonly allPosts = this.blogService.getAllSummaries();
  readonly categories = this.blogService.getCategories();
  readonly selectedCategory = signal<string>('All');
  readonly searchQuery = signal<string>('');

  readonly breadcrumbs: readonly BreadcrumbItem[] = [
    { name: 'Home', path: '/' },
    { name: 'Blog', path: '/blog' },
  ];

  readonly filteredPosts = computed(() => {
    const category = this.selectedCategory();
    const query = this.searchQuery().trim().toLowerCase();

    return this.allPosts.filter((post) => {
      const matchesCat = category === 'All' || post.category === category;
      if (!matchesCat) return false;
      if (!query) return true;

      return (
        post.title.toLowerCase().includes(query) ||
        post.description.toLowerCase().includes(query) ||
        post.category.toLowerCase().includes(query) ||
        post.tags.some((t) => t.toLowerCase().includes(query))
      );
    });
  });

  constructor() {
    this.seo.update({
      title: 'Blog | Expense Splitting Guides, App Comparisons & Budgeting Tips – Tapit',
      description: `Explore ${this.allPosts.length} detailed guides on free Splitwise alternatives in India, roommate expense systems, trip settlement, couples, PG life, and household budgets.`,
      path: '/blog',
      ogType: 'website',
      schemas: [
        {
          '@context': 'https://schema.org',
          '@type': 'Blog',
          name: 'Tapit Expense Guides Blog',
          url: buildAbsoluteUrl('/blog'),
          description: 'Guides on shared bills, trips, roommates, and personal expense tracking in India.',
          blogPost: this.allPosts.map((post) => ({
            '@type': 'BlogPosting',
            headline: post.title,
            url: buildAbsoluteUrl(`/blog/${post.slug}`),
            datePublished: post.date,
            image: buildAssetUrl(post.coverImage),
          })),
        },
        this.seo.breadcrumbSchema(this.breadcrumbs),
      ],
    });
  }

  resetFilters(): void {
    this.selectedCategory.set('All');
    this.searchQuery.set('');
  }
}
