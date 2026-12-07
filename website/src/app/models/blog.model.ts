export interface BlogFaq {
  question: string;
  answer: string;
}

export interface BlogTocItem {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface BlogSummary {
  slug: string;
  title: string;
  seoTitle: string;
  description: string;
  socialDescription: string;
  date: string;
  updatedAt: string;
  author: string;
  category: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  tags: string[];
  keywords: string[];
  coverImage: string;
  coverAlt: string;
  suggestedImageConcept: string;
  internalLinks: string[];
  readingMinutes: number;
  wordCount: number;
  featured: boolean;
  relatedSlugs: string[];
}

export interface BlogPost extends BlogSummary {
  html: string;
  toc: BlogTocItem[];
  ctaHeading: string;
  ctaDescription: string;
  faqs: BlogFaq[];
}
