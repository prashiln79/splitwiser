import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';
import { marked } from 'marked';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBSITE_ROOT = path.resolve(__dirname, '..');
const BLOG_CONTENT_DIR = path.join(WEBSITE_ROOT, 'content', 'blogs');
const OUTPUT_SUMMARIES_TS_PATH = path.join(WEBSITE_ROOT, 'src', 'app', 'data', 'generated-blog-summaries.ts');
const OUTPUT_TS_PATH = path.join(WEBSITE_ROOT, 'src', 'app', 'data', 'generated-blogs.ts');
const OUTPUT_SITEMAP_PATH = path.join(WEBSITE_ROOT, 'public', 'sitemap.xml');
const OUTPUT_ROBOTS_PATH = path.join(WEBSITE_ROOT, 'public', 'robots.txt');

const DEFAULT_ORIGIN = 'https://prashiln79.github.io';
const DEFAULT_BASE_HREF = '/';

function normalizeOrigin(raw) {
  const trimmed = (raw || DEFAULT_ORIGIN).trim().replace(/\/+$/, '');
  return trimmed || DEFAULT_ORIGIN;
}

function normalizeBaseHref(raw) {
  let value = (raw || DEFAULT_BASE_HREF).trim();
  if (!value.startsWith('/')) value = `/${value}`;
  if (!value.endsWith('/')) value = `${value}/`;
  return value;
}

const SITE_ORIGIN = normalizeOrigin(process.env.SITE_ORIGIN);
const SITE_BASE_HREF = normalizeBaseHref(process.env.SITE_BASE_HREF);
const SITE_URL = SITE_BASE_HREF === '/'
  ? SITE_ORIGIN
  : `${SITE_ORIGIN}${SITE_BASE_HREF.replace(/\/+$/, '')}`;

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, 'and')
    .replace(/&#?\w+;/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function decodeHtmlEntities(input) {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function prefixInternalHref(href) {
  if (!href.startsWith('/')) return href;
  if (SITE_BASE_HREF === '/') return href;
  if (href.startsWith(SITE_BASE_HREF)) return href;
  return `${SITE_BASE_HREF.replace(/\/+$/, '')}${href}`;
}

function renderMarkdownWithMetadata(markdownBody) {
  const rawHtml = marked.parse(markdownBody, {
    gfm: true,
    breaks: false,
  });

  const usedIds = new Map();
  const toc = [];

  // Add deterministic IDs to H2 and H3 tags for TOC links and fragment deep-linking
  let processedHtml = rawHtml.replace(/<h([23])>([\s\S]*?)<\/h\1>/g, (_match, levelStr, innerHtml) => {
    const level = Number(levelStr);
    const plainText = stripTags(innerHtml);
    let baseId = slugifyHeading(plainText) || `section-${toc.length + 1}`;
    const count = usedIds.get(baseId) ?? 0;
    usedIds.set(baseId, count + 1);
    const id = count === 0 ? baseId : `${baseId}-${count + 1}`;

    toc.push({
      id,
      text: plainText,
      level,
    });

    return `<h${level} id="${id}">${innerHtml}</h${level}>`;
  });

  // Rewrite root-relative internal links so GitHub Pages subpath (/splitwiser/) always resolves,
  // while storing data-internal-link for instant SPA navigation.
  processedHtml = processedHtml.replace(/<a href="(\/[^"]*)"([^>]*)>/g, (_match, routeHref, rest) => {
    const resolvedHref = prefixInternalHref(routeHref);
    return `<a href="${resolvedHref}" data-internal-link="${routeHref}"${rest}>`;
  });

  // Add rel="noopener noreferrer" to external links safely
  processedHtml = processedHtml.replace(/<a href="(https?:\/\/[^"]+)"([^>]*)>/g, (_match, url, rest) => {
    const hasTarget = /\btarget=/.test(rest);
    const hasRel = /\brel=/.test(rest);
    const extraTarget = hasTarget ? '' : ' target="_blank"';
    const extraRel = hasRel ? '' : ' rel="noopener noreferrer"';
    return `<a href="${url}"${extraTarget}${extraRel}${rest}>`;
  });

  const plainWords = stripTags(processedHtml)
    .split(/\s+/)
    .filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.ceil(plainWords / 210));

  return {
    html: processedHtml,
    toc,
    wordCount: plainWords,
    readingMinutes,
  };
}

function ensureString(value, field, filename) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`[generate-content] Missing or empty "${field}" in ${filename}`);
  }
  return value.trim();
}

function ensureStringArray(value, fallback = []) {
  if (!Array.isArray(value)) return fallback;
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function ensureFaqs(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item.question === 'string' && typeof item.answer === 'string')
    .map((item) => ({
      question: item.question.trim(),
      answer: item.answer.trim(),
    }));
}

function computeRelatedSlugs(current, allPosts) {
  const currentTags = new Set(current.tags.map((t) => t.toLowerCase()));
  return allPosts
    .filter((candidate) => candidate.slug !== current.slug)
    .map((candidate) => {
      let score = candidate.category === current.category ? 3 : 0;
      for (const tag of candidate.tags) {
        if (currentTags.has(tag.toLowerCase())) {
          score += 2;
        }
      }
      if (candidate.featured) score += 0.5;
      return { slug: candidate.slug, score, date: candidate.date };
    })
    .sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    .slice(0, 3)
    .map((entry) => entry.slug);
}

function escapeXml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildPageUrl(routePath) {
  if (routePath === '/') {
    return `${SITE_URL}/`;
  }
  const cleanRoute = `/${routePath.replace(/^\/+|\/+$/g, '')}`;
  return `${SITE_URL}${cleanRoute}`;
}

function generateSitemapXml(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const latestPostDate = posts[0]?.updatedAt || today;

  const staticRoutes = [
    { path: '/', lastmod: latestPostDate, changefreq: 'weekly', priority: '1.0' },
    { path: '/features', lastmod: today, changefreq: 'monthly', priority: '0.9' },
    { path: '/blog', lastmod: latestPostDate, changefreq: 'weekly', priority: '0.9' },
    { path: '/about', lastmod: today, changefreq: 'monthly', priority: '0.7' },
    { path: '/contact', lastmod: today, changefreq: 'monthly', priority: '0.6' },
    { path: '/privacy-policy', lastmod: today, changefreq: 'yearly', priority: '0.5' },
  ];

  const blogRoutes = posts.map((post) => ({
    path: `/blog/${post.slug}`,
    lastmod: post.updatedAt || post.date,
    changefreq: 'monthly',
    priority: '0.8',
  }));

  const entries = [...staticRoutes, ...blogRoutes].map(
    (entry) => `  <url>
    <loc>${escapeXml(buildPageUrl(entry.path))}</loc>
    <lastmod>${escapeXml(entry.lastmod)}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>
`;
}

function generateRobotsTxt() {
  const sitemapUrl = buildPageUrl('/sitemap.xml');
  return `User-agent: *
Allow: /
Disallow: /404
Disallow: /404.html

Sitemap: ${sitemapUrl}
`;
}

function run() {
  fs.mkdirSync(BLOG_CONTENT_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(OUTPUT_TS_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(OUTPUT_SITEMAP_PATH), { recursive: true });

  const files = fs
    .readdirSync(BLOG_CONTENT_DIR)
    .filter((name) => name.endsWith('.md'))
    .sort();

  const seenSlugs = new Set();
  const parsedPosts = [];

  for (const filename of files) {
    const filePath = path.join(BLOG_CONTENT_DIR, filename);
    const rawContent = fs.readFileSync(filePath, 'utf8');
    const { data, content } = matter(rawContent);

    const title = ensureString(data.title, 'title', filename);
    const slug = ensureString(data.slug || filename.replace(/\.md$/, ''), 'slug', filename);
    if (seenSlugs.has(slug)) {
      throw new Error(`[generate-content] Duplicate slug "${slug}" found in ${filename}`);
    }
    seenSlugs.add(slug);

    const seoTitle = typeof data.seoTitle === 'string' && data.seoTitle.trim() ? data.seoTitle.trim() : title;
    const description = ensureString(data.description, 'description', filename);
    const socialDescription =
      typeof data.socialDescription === 'string' && data.socialDescription.trim()
        ? data.socialDescription.trim()
        : description;
    const date = ensureString(data.date, 'date', filename);
    const updatedAt = typeof data.updatedAt === 'string' && data.updatedAt.trim() ? data.updatedAt.trim() : date;
    const author = typeof data.author === 'string' && data.author.trim() ? data.author.trim() : 'Prashil Wadkar';
    const category = ensureString(data.category, 'category', filename);
    const primaryKeyword =
      typeof data.primaryKeyword === 'string' && data.primaryKeyword.trim()
        ? data.primaryKeyword.trim()
        : title.toLowerCase();
    const secondaryKeywords = ensureStringArray(data.secondaryKeywords, []);
    const tags = ensureStringArray(data.tags, [category]);
    const keywords = ensureStringArray(
      data.keywords,
      [primaryKeyword, ...secondaryKeywords, ...tags].filter(Boolean)
    );
    const coverImage = typeof data.coverImage === 'string' && data.coverImage.trim()
      ? data.coverImage.trim().replace(/^\/+/, '')
      : 'images/tapit-feature-banner.jpg';
    const coverAlt = ensureString(data.coverAlt || title, 'coverAlt', filename);
    const suggestedImageConcept =
      typeof data.suggestedImageConcept === 'string' && data.suggestedImageConcept.trim()
        ? data.suggestedImageConcept.trim()
        : `Clean editorial illustration representing ${title}`;
    const internalLinks = ensureStringArray(data.internalLinks, []);
    const ctaHeading = typeof data.ctaHeading === 'string' && data.ctaHeading.trim()
      ? data.ctaHeading.trim()
      : 'Split every shared rupee clearly with Tapit';
    const ctaDescription = typeof data.ctaDescription === 'string' && data.ctaDescription.trim()
      ? data.ctaDescription.trim()
      : 'Try Tapit – Split Expenses, a free Android app for shared groups, trips, and personal spending.';
    const faqs = ensureFaqs(data.faqs);
    const featured = Boolean(data.featured);

    const rendered = renderMarkdownWithMetadata(content);

    parsedPosts.push({
      slug,
      title,
      seoTitle,
      description,
      socialDescription,
      date,
      updatedAt,
      author,
      category,
      primaryKeyword,
      secondaryKeywords,
      tags,
      keywords,
      coverImage,
      coverAlt,
      suggestedImageConcept,
      internalLinks,
      readingMinutes: rendered.readingMinutes,
      wordCount: rendered.wordCount,
      featured,
      html: rendered.html,
      toc: rendered.toc,
      ctaHeading,
      ctaDescription,
      faqs,
      relatedSlugs: [],
    });
  }

  // Sort newest first, with optional stable title tiebreaker
  parsedPosts.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));

  for (const post of parsedPosts) {
    post.relatedSlugs = computeRelatedSlugs(post, parsedPosts);
  }

  const summaries = parsedPosts.map(
    ({ html: _h, toc: _t, ctaHeading: _ch, ctaDescription: _cd, faqs: _f, ...summary }) => summary
  );
  const categories = Array.from(new Set(parsedPosts.map((p) => p.category)));
  const envData = {
    origin: SITE_ORIGIN,
    baseHref: SITE_BASE_HREF,
    siteUrl: SITE_URL,
  };

  const summariesTsContent = `/* eslint-disable */
// AUTO-GENERATED BY scripts/generate-content.mjs — DO NOT EDIT MANUALLY.
import type { BlogSummary } from '../models/blog.model';

export const GENERATED_SITE_ENV = ${JSON.stringify(envData, null, 2)} as const;

export const BLOG_CATEGORIES: readonly string[] = ${JSON.stringify(categories, null, 2)};

export const BLOG_SUMMARIES: readonly BlogSummary[] = ${JSON.stringify(summaries, null, 2)};
`;

  const tsContent = `/* eslint-disable */
// AUTO-GENERATED BY scripts/generate-content.mjs — DO NOT EDIT MANUALLY.
import type { BlogPost } from '../models/blog.model';

export const BLOG_POSTS: readonly BlogPost[] = ${JSON.stringify(parsedPosts, null, 2)};
`;

  fs.writeFileSync(OUTPUT_SUMMARIES_TS_PATH, summariesTsContent, 'utf8');
  fs.writeFileSync(OUTPUT_TS_PATH, tsContent, 'utf8');
  fs.writeFileSync(OUTPUT_SITEMAP_PATH, generateSitemapXml(parsedPosts), 'utf8');
  fs.writeFileSync(OUTPUT_ROBOTS_PATH, generateRobotsTxt(), 'utf8');

  console.log(
    `[generate-content] Built ${parsedPosts.length} blog post(s) -> generated-blog-summaries.ts, generated-blogs.ts, sitemap.xml, robots.txt (siteUrl=${SITE_URL})`
  );
}

run();
