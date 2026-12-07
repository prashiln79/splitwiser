import { DatePipe, DOCUMENT, isPlatformBrowser } from '@angular/common';
import { ChangeDetectionStrategy, Component, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BlogCardComponent } from '../components/blog-card.component';
import { BreadcrumbsComponent } from '../components/breadcrumbs.component';
import { FaqAccordionComponent } from '../components/faq-accordion.component';
import { PlayCtaComponent } from '../components/play-cta.component';
import { BLOG_POSTS } from '../data/generated-blogs';
import type { BlogPost, BlogSummary } from '../models/blog.model';
import { BlogService } from '../services/blog.service';
import { SeoService, type BreadcrumbItem } from '../services/seo.service';

@Component({
  selector: 'app-blog-detail-page',
  imports: [RouterLink, DatePipe, BreadcrumbsComponent, PlayCtaComponent, FaqAccordionComponent, BlogCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (post(); as article) {
      <article>
        <!-- Header -->
        <header class="relative overflow-hidden border-b border-[var(--border)] pb-10 pt-10 sm:pb-12 sm:pt-14">
          <div class="hero-facets-pattern" aria-hidden="true"></div>
          <div class="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div class="max-w-5xl">
              <app-breadcrumbs [items]="breadcrumbs()" />

              <div class="flex flex-wrap items-center gap-2.5 text-xs font-medium text-[var(--text-muted)] sm:text-sm">
                <span class="rounded-full bg-[var(--accent-soft)] px-3 py-1 font-bold text-[var(--accent)]">
                  {{ article.category }}
                </span>
                <span aria-hidden="true">·</span>
                <span>Published <time [attr.datetime]="article.date">{{ article.date | date: 'MMM d, y' }}</time></span>
                @if (article.updatedAt && article.updatedAt !== article.date) {
                  <span aria-hidden="true">·</span>
                  <span>Updated <time [attr.datetime]="article.updatedAt">{{ article.updatedAt | date: 'MMM d, y' }}</time></span>
                }
                <span aria-hidden="true">·</span>
                <span>{{ article.readingMinutes }} min read</span>
              </div>

              <h1 class="mt-4 text-3xl font-black tracking-tight text-[var(--text-strong)] sm:text-4xl lg:text-5xl">
                {{ article.title }}
              </h1>

              <p class="mt-4 text-lg leading-relaxed text-[var(--text)]">
                {{ article.description }}
              </p>

              <div class="mt-6 flex items-center gap-3">
                <img
                  src="images/tapit-icon.png"
                  alt="Tapit logo"
                  width="36"
                  height="36"
                  class="h-9 w-9 rounded-full border border-[var(--border)] object-cover"
                />
                <div class="text-sm">
                  <p class="font-bold text-[var(--text-strong)]">{{ article.author }}</p>
                  <p class="text-xs text-[var(--text-muted)]">Creator of Tapit – Split Expenses</p>
                </div>
              </div>
            </div>

            <div class="mt-8 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)]">
              <img
                [src]="article.coverImage"
                [alt]="article.coverAlt"
                width="1024"
                height="500"
                loading="eager"
                fetchpriority="high"
                class="max-h-[460px] w-full object-cover"
              />
            </div>
          </div>
        </header>

        <!-- Body & Table of Contents -->
        <div class="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div class="grid gap-12 lg:grid-cols-12">
            <!-- Sticky Sidebar TOC on Desktop -->
            @if (article.toc.length > 0) {
              <aside class="lg:col-span-4 lg:order-2">
                <div class="space-y-6 lg:sticky lg:top-8">
                  <nav
                    aria-label="Table of contents"
                    class="rounded-2xl border border-[var(--border)] bg-[var(--surface-subtle)] p-5"
                  >
                    <p class="text-xs font-bold tracking-wider text-[var(--text-strong)] uppercase">In this guide</p>
                    <ul class="mt-3 space-y-2 text-sm">
                      @for (item of article.toc; track item.id) {
                        <li [class.pl-3]="item.level === 3">
                          <a
                            [routerLink]="[]"
                            [fragment]="item.id"
                            (click)="scrollToHeading($event, item.id)"
                            class="block leading-snug text-[var(--text-muted)] hover:text-[var(--accent)]"
                            [class.font-semibold]="item.level === 2"
                          >
                            {{ item.text }}
                          </a>
                        </li>
                      }
                    </ul>
                  </nav>

                  <div class="hidden rounded-2xl border border-[var(--border-card)] bg-[var(--surface)] p-6 shadow-sm lg:block">
                    <p class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Free Android App</p>
                    <h2 class="mt-1.5 text-lg font-extrabold text-[var(--text-strong)]">
                      {{ article.ctaHeading }}
                    </h2>
                    <p class="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                      {{ article.ctaDescription }}
                    </p>
                    <div class="mt-4">
                      <app-play-cta variant="gradient" [fullWidth]="true" />
                    </div>
                  </div>
                </div>
              </aside>
            }

            <!-- Main Prose Content -->
            <div [class]="article.toc.length > 0 ? 'lg:col-span-8 lg:order-1' : 'lg:col-span-8 lg:col-start-3'">
              <div
                class="article-prose"
                [innerHTML]="trustedHtml()"
                (click)="handleProseClick($event)"
              ></div>

              <!-- End of Article CTA Card -->
              <div class="mt-12 rounded-2xl border border-[var(--border-card)] bg-[var(--surface-pastel)] p-6 sm:p-8">
                <span class="inline-block rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[var(--accent-contrast)]">
                  Try Tapit Free on Android
                </span>
                <h2 class="mt-3 text-2xl font-extrabold tracking-tight text-[var(--text-strong)]">
                  {{ article.ctaHeading }}
                </h2>
                <p class="mt-2.5 max-w-xl text-sm leading-relaxed text-[var(--text)] sm:text-base">
                  {{ article.ctaDescription }}
                </p>
                <div class="mt-6 flex flex-wrap items-center gap-4">
                  <app-play-cta variant="primary" />
                  <a routerLink="/features" class="text-sm font-bold text-[var(--accent)] hover:underline">
                    See all features →
                  </a>
                </div>
              </div>

              <!-- Article FAQs -->
              @if (article.faqs.length > 0) {
                <section class="mt-12">
                  <h2 class="mb-5 text-2xl font-extrabold tracking-tight text-[var(--text-strong)]">
                    Common questions
                  </h2>
                  <app-faq-accordion [faqs]="article.faqs" />
                </section>
              }

              <!-- Tags -->
              <div class="mt-10 flex flex-wrap gap-2 border-t border-[var(--border)] pt-6">
                @for (tag of article.tags; track tag) {
                  <span class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1 text-xs font-medium text-[var(--text-muted)]">
                    #{{ tag }}
                  </span>
                }
              </div>
            </div>
          </div>
        </div>
      </article>

      <!-- Related Guides -->
      @if (relatedPosts().length > 0) {
        <section class="border-t border-[var(--border)] bg-[var(--surface-subtle)] py-14 sm:py-16">
          <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div class="flex items-end justify-between gap-4">
              <div>
                <h2 class="text-2xl font-extrabold tracking-tight text-[var(--text-strong)] sm:text-3xl">
                  Related guides
                </h2>
                <p class="mt-1 text-sm text-[var(--text-muted)]">Continue exploring practical expense sharing strategies.</p>
              </div>
              <a routerLink="/blog" class="text-sm font-bold text-[var(--accent)] hover:underline">
                All articles →
              </a>
            </div>
            <div class="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              @for (item of relatedPosts(); track item.slug) {
                <app-blog-card [post]="item" />
              }
            </div>
          </div>
        </section>
      }
    } @else {
      <section class="mx-auto max-w-2xl px-4 py-20 text-center sm:px-6">
        <span class="text-xs font-bold tracking-wider text-[var(--accent)] uppercase">Article Not Found</span>
        <h1 class="mt-2 text-3xl font-black text-[var(--text-strong)]">We couldn't find that article</h1>
        <p class="mt-3 text-base text-[var(--text-muted)]">
          The guide URL may have moved or is not published yet. Browse all Tapit blog articles below.
        </p>
        <div class="mt-6 flex justify-center gap-3">
          <a routerLink="/blog" class="btn-tactile">
            Browse Blog
          </a>
          <a routerLink="/" class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--text-strong)]">
            Go Home
          </a>
        </div>
      </section>
    }
  `,
})
export class BlogDetailPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly blogService = inject(BlogService);
  private readonly seo = inject(SeoService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly document = inject(DOCUMENT);
  private readonly platformId = inject(PLATFORM_ID);

  readonly post = signal<BlogPost | undefined>(undefined);
  readonly relatedPosts = signal<readonly BlogSummary[]>([]);

  readonly breadcrumbs = computed<readonly BreadcrumbItem[]>(() => {
    const current = this.post();
    if (!current) {
      return [
        { name: 'Home', path: '/' },
        { name: 'Blog', path: '/blog' },
      ];
    }
    return [
      { name: 'Home', path: '/' },
      { name: 'Blog', path: '/blog' },
      { name: current.title, path: `/blog/${current.slug}` },
    ];
  });

  readonly trustedHtml = computed<SafeHtml>(() => {
    const current = this.post();
    return current ? this.sanitizer.bypassSecurityTrustHtml(current.html) : '';
  });

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      this.loadArticle(params.get('slug') ?? '');
    });
  }

  private loadArticle(slug: string): void {
    const found = BLOG_POSTS.find((item) => item.slug === slug);
    this.post.set(found);

    if (!found) {
      this.relatedPosts.set([]);
      this.seo.update({
        title: 'Article Not Found | Tapit Blog',
        description: 'Browse free expense sharing and budgeting guides on the Tapit blog.',
        path: `/blog/${slug}`,
        robots: 'noindex, follow',
      });
      return;
    }

    this.relatedPosts.set(this.blogService.getRelatedPosts(found.relatedSlugs));

    const schemas: Record<string, unknown>[] = [
      this.seo.articleSchema(found),
      this.seo.breadcrumbSchema([
        { name: 'Home', path: '/' },
        { name: 'Blog', path: '/blog' },
        { name: found.title, path: `/blog/${found.slug}` },
      ]),
    ];

    if (found.faqs.length > 0) {
      schemas.push(this.seo.faqSchema(found.faqs));
    }

    this.seo.update({
      title: found.seoTitle,
      description: found.description,
      socialDescription: found.socialDescription,
      path: `/blog/${found.slug}`,
      ogType: 'article',
      image: found.coverImage,
      keywords: found.keywords,
      publishedTime: found.date,
      modifiedTime: found.updatedAt || found.date,
      section: found.category,
      schemas,
    });

    if (isPlatformBrowser(this.platformId)) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  scrollToHeading(event: Event, id: string): void {
    event.preventDefault();
    if (!isPlatformBrowser(this.platformId)) return;
    const target = this.document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  handleProseClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest('a[data-internal-link]') as HTMLAnchorElement | null;
    if (!anchor) return;
    const internalRoute = anchor.getAttribute('data-internal-link');
    if (internalRoute) {
      event.preventDefault();
      void this.router.navigateByUrl(internalRoute);
    }
  }
}
