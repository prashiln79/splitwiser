import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBSITE_ROOT = path.resolve(__dirname, '..');
const BROWSER_DIST = path.join(WEBSITE_ROOT, 'dist', 'tapit-web', 'browser');
const BLOG_CONTENT_DIR = path.join(WEBSITE_ROOT, 'content', 'blogs');

function assert(condition, message) {
  if (!condition) {
    throw new Error(`[verify-ssg] FAIL: ${message}`);
  }
}

function readDistFile(relPath) {
  const fullPath = path.join(BROWSER_DIST, relPath);
  assert(fs.existsSync(fullPath), `Missing built file: ${relPath}`);
  return fs.readFileSync(fullPath, 'utf8');
}

function extractMatch(html, regex, label, relPath) {
  const match = html.match(regex);
  assert(match && match[1], `Missing ${label} in ${relPath}`);
  return match[1].trim();
}

function extractMetaContent(html, attrName, attrValue, relPath) {
  const tagRegex = /<meta\s+([^>]+)>/gi;
  for (const match of html.matchAll(tagRegex)) {
    const attrs = match[1];
    const nameMatch = attrs.match(new RegExp(`${attrName}=["']([^"']*)["']`, 'i'));
    if (nameMatch && nameMatch[1].toLowerCase() === attrValue.toLowerCase()) {
      const contentMatch = attrs.match(/content=["']([^"']*)["']/i);
      if (contentMatch) {
        return contentMatch[1].trim();
      }
    }
  }
  throw new Error(`[verify-ssg] FAIL: Missing <meta ${attrName}="${attrValue}"> in ${relPath}`);
}

function extractCanonical(html, relPath) {
  const tagRegex = /<link\s+([^>]+)>/gi;
  for (const match of html.matchAll(tagRegex)) {
    const attrs = match[1];
    if (/rel=["']canonical["']/i.test(attrs)) {
      const hrefMatch = attrs.match(/href=["']([^"']*)["']/i);
      if (hrefMatch && hrefMatch[1]) {
        return hrefMatch[1].trim();
      }
    }
  }
  throw new Error(`[verify-ssg] FAIL: Missing <link rel="canonical"> in ${relPath}`);
}

function run() {
  assert(fs.existsSync(BROWSER_DIST), `Missing dist output: ${BROWSER_DIST}`);
  assert(fs.existsSync(path.join(BROWSER_DIST, '.nojekyll')), 'Missing .nojekyll');
  const sitemap = readDistFile('sitemap.xml');
  const robots = readDistFile('robots.txt');
  readDistFile('404.html');

  assert(robots.includes('Sitemap:'), 'robots.txt is missing Sitemap directive');

  const blogFiles = fs
    .readdirSync(BLOG_CONTENT_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => f.replace(/\.md$/, ''));

  assert(blogFiles.length >= 10, `Expected at least 10 blog articles, found ${blogFiles.length}`);

  const indexableHtmlFiles = [
    'index.html',
    'about/index.html',
    'features/index.html',
    'blog/index.html',
    'privacy-policy/index.html',
    'contact/index.html',
    ...blogFiles.map((slug) => `blog/${slug}/index.html`),
  ];

  // Ensure legacy endpoints and admin entrypoints are present for GitHub Pages
  readDistFile('privacy-policy.html');
  readDistFile('delete-account.html');
  readDistFile('download/index.html');
  readDistFile('admin/index.html');
  readDistFile('admin.html');
  const notFoundFallback = readDistFile('404.html');
  assert(
    notFoundFallback.includes('<app-root'),
    '404.html must contain <app-root> so client-side routes boot on GitHub Pages'
  );

  const seenTitles = new Set();
  const seenDescriptions = new Set();
  const seenCanonicals = new Set();

  for (const relPath of indexableHtmlFiles) {
    const html = readDistFile(relPath);
    const title = extractMatch(html, /<title>([\s\S]*?)<\/title>/i, '<title>', relPath);
    const description = extractMetaContent(html, 'name', 'description', relPath);
    const canonical = extractCanonical(html, relPath);

    assert(title !== 'TapitWeb', `Placeholder title found in ${relPath}`);
    assert(!seenTitles.has(title), `Duplicate <title> "${title}" in ${relPath}`);
    seenTitles.add(title);

    assert(description.length >= 60, `Description too short (${description.length} chars) in ${relPath}`);
    assert(!seenDescriptions.has(description), `Duplicate description in ${relPath}`);
    seenDescriptions.add(description);

    assert(!seenCanonicals.has(canonical), `Duplicate canonical "${canonical}" in ${relPath}`);
    seenCanonicals.add(canonical);

    assert(sitemap.includes(`<loc>${canonical}</loc>`), `Canonical ${canonical} missing from sitemap.xml`);
    assert(/<h1[\s>]/i.test(html), `Missing <h1> tag in ${relPath}`);

    const lower = html.toLowerCase();
    assert(!lower.includes('lorem ipsum'), `Placeholder "lorem ipsum" text in ${relPath}`);
    assert(!lower.includes('download tapit on the app store'), `Fabricated App Store CTA in ${relPath}`);

    const jsonLdMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
    assert(jsonLdMatches.length >= 1, `Missing JSON-LD structured data in ${relPath}`);
    for (const m of jsonLdMatches) {
      try {
        JSON.parse(m[1]);
      } catch (err) {
        throw new Error(`[verify-ssg] FAIL: Invalid JSON-LD in ${relPath}: ${err.message}`);
      }
    }

    // Verify every local image exists on disk and carries descriptive alt text
    for (const imgMatch of html.matchAll(/<img\s+([^>]+)>/gi)) {
      const attrs = imgMatch[1];
      const srcMatch = attrs.match(/src=["']([^"']+)["']/i);
      const altMatch = attrs.match(/alt=["']([^"']*)["']/i);
      assert(altMatch && altMatch[1].trim().length > 0, `Missing or empty image alt text in ${relPath}`);
      if (srcMatch && !/^https?:\/\//i.test(srcMatch[1]) && !srcMatch[1].startsWith('data:')) {
        const assetRel = srcMatch[1].replace(/^\/(?:splitwiser\/)?/, '');
        assert(fs.existsSync(path.join(BROWSER_DIST, assetRel)), `Missing image asset ${assetRel} referenced in ${relPath}`);
      }
    }

    // Verify internal links resolve to valid prerendered routes/files
    const baseHrefMatch = html.match(/<base\s+href=["']([^"']*)["']/i);
    const baseHref = baseHrefMatch ? baseHrefMatch[1] : '/';
    for (const hrefMatch of html.matchAll(/<a\s+[^>]*href=["']([^"']+)["']/gi)) {
      const href = hrefMatch[1];
      if (/^(https?:|mailto:|tel:|#)/i.test(href)) continue;
      if (href.startsWith('/')) {
        let normalized = href;
        if (baseHref !== '/' && normalized.startsWith(baseHref)) {
          normalized = normalized.slice(baseHref.length);
        } else if (baseHref !== '/' && !normalized.startsWith(baseHref)) {
          throw new Error(`[verify-ssg] FAIL: Internal href "${href}" missing baseHref "${baseHref}" in ${relPath}`);
        }
        const withoutHash = normalized.split('#')[0].split('?')[0].replace(/^\/+|\/+$/g, '');
        if (!withoutHash) {
          assert(fs.existsSync(path.join(BROWSER_DIST, 'index.html')), `Missing root index.html for href ${href}`);
        } else {
          const directFile = path.join(BROWSER_DIST, withoutHash);
          const dirIndex = path.join(BROWSER_DIST, withoutHash, 'index.html');
          assert(
            fs.existsSync(directFile) || fs.existsSync(dirIndex),
            `Broken internal link "${href}" (resolved "${withoutHash}") in ${relPath}`
          );
        }
      }
    }
  }

  console.log(
    `[verify-ssg] PASS: Verified ${indexableHtmlFiles.length} prerendered SEO pages, ${blogFiles.length} articles, unique titles/descriptions/canonicals, JSON-LD, sitemap.xml, robots.txt, and legacy HTML aliases.`
  );
}

run();
