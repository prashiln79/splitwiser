import { Injectable } from '@angular/core';
import { BLOG_CATEGORIES, BLOG_SUMMARIES } from '../data/generated-blog-summaries';
import type { BlogSummary } from '../models/blog.model';

@Injectable({ providedIn: 'root' })
export class BlogService {
  getAllSummaries(): readonly BlogSummary[] {
    return BLOG_SUMMARIES;
  }

  getLatestSummaries(count = 4): readonly BlogSummary[] {
    return BLOG_SUMMARIES.slice(0, count);
  }

  getCategories(): readonly string[] {
    return BLOG_CATEGORIES;
  }

  getRelatedPosts(relatedSlugs: readonly string[]): readonly BlogSummary[] {
    const summaryMap = new Map(BLOG_SUMMARIES.map((item) => [item.slug, item]));
    return relatedSlugs
      .map((slug) => summaryMap.get(slug))
      .filter((item): item is BlogSummary => Boolean(item));
  }
}
