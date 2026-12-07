import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { buildAbsoluteUrl, buildAssetUrl, SITE_CONFIG } from '../data/site.config';
import type { BlogFaq, BlogPost } from '../models/blog.model';

export interface BreadcrumbItem {
  name: string;
  path: string;
}

export interface SeoOptions {
  title: string;
  description: string;
  socialDescription?: string;
  path: string;
  ogType?: 'website' | 'article';
  image?: string;
  robots?: string;
  keywords?: readonly string[];
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  schemas?: readonly Record<string, unknown>[];
}

@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly titleService = inject(Title);
  private readonly metaService = inject(Meta);
  private readonly document = inject(DOCUMENT);

  update(options: SeoOptions): void {
    const canonicalUrl = buildAbsoluteUrl(options.path);
    const ogImageUrl = buildAssetUrl(options.image || SITE_CONFIG.defaultOgImage);
    const ogType = options.ogType ?? 'website';
    const robots = options.robots ?? 'index, follow';
    const socialDesc = options.socialDescription?.trim() || options.description;

    this.titleService.setTitle(options.title);

    this.metaService.updateTag({ name: 'description', content: options.description });
    this.metaService.updateTag({ name: 'robots', content: robots });

    if (options.keywords?.length) {
      this.metaService.updateTag({ name: 'keywords', content: options.keywords.join(', ') });
    } else {
      this.metaService.removeTag('name="keywords"');
    }

    this.metaService.updateTag({ property: 'og:site_name', content: SITE_CONFIG.appName });
    this.metaService.updateTag({ property: 'og:locale', content: 'en_IN' });
    this.metaService.updateTag({ property: 'og:type', content: ogType });
    this.metaService.updateTag({ property: 'og:title', content: options.title });
    this.metaService.updateTag({ property: 'og:description', content: socialDesc });
    this.metaService.updateTag({ property: 'og:url', content: canonicalUrl });
    this.metaService.updateTag({ property: 'og:image', content: ogImageUrl });

    this.metaService.updateTag({ name: 'twitter:card', content: SITE_CONFIG.twitterCard });
    this.metaService.updateTag({ name: 'twitter:title', content: options.title });
    this.metaService.updateTag({ name: 'twitter:description', content: socialDesc });
    this.metaService.updateTag({ name: 'twitter:image', content: ogImageUrl });

    if (ogType === 'article' && options.publishedTime) {
      this.metaService.updateTag({ property: 'article:published_time', content: options.publishedTime });
    } else {
      this.metaService.removeTag('property="article:published_time"');
    }

    if (ogType === 'article' && options.modifiedTime) {
      this.metaService.updateTag({ property: 'article:modified_time', content: options.modifiedTime });
    } else {
      this.metaService.removeTag('property="article:modified_time"');
    }

    if (ogType === 'article' && options.section) {
      this.metaService.updateTag({ property: 'article:section', content: options.section });
    } else {
      this.metaService.removeTag('property="article:section"');
    }

    this.setCanonicalLink(canonicalUrl);
    this.setJsonLdSchemas(options.schemas ?? []);
  }

  organizationSchema(): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_CONFIG.shortName,
      alternateName: SITE_CONFIG.appName,
      url: buildAbsoluteUrl('/'),
      logo: buildAssetUrl('images/tapit-icon.png'),
      email: SITE_CONFIG.contactEmail,
      founder: {
        '@type': 'Person',
        name: SITE_CONFIG.developerName,
      },
      sameAs: [SITE_CONFIG.playStoreUrl, SITE_CONFIG.githubRepoUrl],
    };
  }

  websiteSchema(): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_CONFIG.appName,
      url: buildAbsoluteUrl('/'),
      description: SITE_CONFIG.tagline,
      inLanguage: 'en-IN',
    };
  }

  softwareApplicationSchema(): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: SITE_CONFIG.appName,
      operatingSystem: 'Android',
      applicationCategory: 'FinanceApplication',
      downloadUrl: SITE_CONFIG.playStoreUrl,
      installUrl: SITE_CONFIG.playStoreUrl,
      url: buildAbsoluteUrl('/'),
      image: buildAssetUrl('images/tapit-feature-banner.jpg'),
      description:
        'Free Android expense splitting and personal expense tracking app with 6 split modes, Simplify Debts, offline SQLite storage, group budgets, and zero ads.',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'INR',
      },
      author: {
        '@type': 'Person',
        name: SITE_CONFIG.developerName,
      },
    };
  }

  breadcrumbSchema(items: readonly BreadcrumbItem[]): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: items.map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: item.name,
        item: buildAbsoluteUrl(item.path),
      })),
    };
  }

  faqSchema(faqs: readonly BlogFaq[]): Record<string, unknown> {
    return {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    };
  }

  articleSchema(post: BlogPost): Record<string, unknown> {
    const url = buildAbsoluteUrl(`/blog/${post.slug}`);
    return {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': url,
      },
      headline: post.title,
      description: post.description,
      image: [buildAssetUrl(post.coverImage)],
      datePublished: post.date,
      dateModified: post.updatedAt || post.date,
      wordCount: post.wordCount,
      articleSection: post.category,
      keywords: post.keywords.join(', '),
      inLanguage: 'en-IN',
      author: {
        '@type': 'Person',
        name: post.author,
      },
      publisher: {
        '@type': 'Organization',
        name: SITE_CONFIG.appName,
        logo: {
          '@type': 'ImageObject',
          url: buildAssetUrl('images/tapit-icon.png'),
        },
      },
    };
  }

  private setCanonicalLink(url: string): void {
    const head = this.document.head;
    let link = head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      head.appendChild(link);
    }
    link.setAttribute('href', url);
  }

  private setJsonLdSchemas(schemas: readonly Record<string, unknown>[]): void {
    const head = this.document.head;
    head.querySelectorAll('script[data-seo-schema="true"]').forEach((el) => el.remove());

    for (const schema of schemas) {
      const script = this.document.createElement('script');
      script.setAttribute('type', 'application/ld+json');
      script.setAttribute('data-seo-schema', 'true');
      script.textContent = JSON.stringify(schema);
      head.appendChild(script);
    }
  }
}
