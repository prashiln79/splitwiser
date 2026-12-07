import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import matter from 'gray-matter';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBSITE_ROOT = path.resolve(__dirname, '..');
const BLOG_CONTENT_DIR = path.join(WEBSITE_ROOT, 'content', 'blogs');
const PUBLIC_DIR = path.join(WEBSITE_ROOT, 'public');

const BANNED_PHRASES = [
  "in today's fast-paced world",
  'in todays fast-paced world',
  'delve into',
  'game-changer',
  'game changer',
  'revolutionize',
  'say goodbye to',
  'look no further',
  'in this comprehensive guide',
  'lorem ipsum',
];

const UNSUPPORTED_APP_CLAIMS = [
  'tapit reads your sms',
  'automatic sms detection in tapit',
  'download tapit on the app store',
  'tapit on iphone',
  'scan receipts automatically with ocr in tapit',
  'pay directly via upi inside tapit',
];

function fail(errors) {
  for (const err of errors) {
    console.error(`[lint-blogs] ERROR: ${err}`);
  }
  process.exit(1);
}

function run() {
  const files = fs
    .readdirSync(BLOG_CONTENT_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  if (files.length === 0) {
    fail(['No Markdown articles found in content/blogs/']);
  }

  const errors = [];
  const warnings = [];
  const seenTitles = new Set();
  const seenPrimaryKeywords = new Set();

  for (const file of files) {
    const raw = fs.readFileSync(path.join(BLOG_CONTENT_DIR, file), 'utf8');
    const { data, content } = matter(raw);

    const reqStrings = [
      'title',
      'seoTitle',
      'description',
      'socialDescription',
      'slug',
      'date',
      'author',
      'category',
      'primaryKeyword',
      'coverImage',
      'coverAlt',
      'suggestedImageConcept',
    ];

    for (const key of reqStrings) {
      if (typeof data[key] !== 'string' || !data[key].trim()) {
        errors.push(`${file}: missing required metadata field "${key}"`);
      }
    }

    if (typeof data.seoTitle === 'string') {
      const len = data.seoTitle.trim().length;
      if (len > 62) {
        errors.push(`${file}: seoTitle too long (${len} chars, target <= 60): "${data.seoTitle}"`);
      }
      if (seenTitles.has(data.seoTitle.trim())) {
        errors.push(`${file}: duplicate seoTitle "${data.seoTitle}"`);
      }
      seenTitles.add(data.seoTitle.trim());
    }

    if (typeof data.description === 'string') {
      const len = data.description.trim().length;
      if (len < 130 || len > 165) {
        errors.push(`${file}: description length ${len} outside 130–165 chars`);
      }
    }

    if (typeof data.primaryKeyword === 'string') {
      const kw = data.primaryKeyword.trim().toLowerCase();
      if (seenPrimaryKeywords.has(kw)) {
        errors.push(`${file}: duplicate primaryKeyword "${data.primaryKeyword}"`);
      }
      seenPrimaryKeywords.add(kw);
    }

    if (!Array.isArray(data.secondaryKeywords) || data.secondaryKeywords.length < 3) {
      errors.push(`${file}: must provide at least 3 secondaryKeywords`);
    }

    if (!Array.isArray(data.internalLinks) || data.internalLinks.length < 2) {
      errors.push(`${file}: must document at least 2 internalLinks`);
    } else {
      for (const link of data.internalLinks) {
        if (typeof link !== 'string' || !content.includes(`](${link})`)) {
          errors.push(`${file}: declared internalLink "${link}" is not actually linked in Markdown body`);
        }
      }
    }

    if (!Array.isArray(data.faqs) || data.faqs.length < 3) {
      errors.push(`${file}: must provide at least 3 faqs`);
    }

    if (typeof data.coverImage === 'string') {
      const assetPath = path.join(PUBLIC_DIR, data.coverImage.replace(/^\/+/, ''));
      if (!fs.existsSync(assetPath)) {
        errors.push(`${file}: missing coverImage file at public/${data.coverImage}`);
      }
    }

    // Body structure checks
    if (/^#\s+/m.test(content)) {
      errors.push(`${file}: Markdown body contains an H1 (# ...). Keep title in frontmatter and start body headings at ## so HTML has strictly one <h1>.`);
    }

    const h2Count = (content.match(/^##\s+/gm) || []).length;
    if (h2Count < 3) {
      errors.push(`${file}: expected at least 3 H2 sections, found ${h2Count}`);
    }

    if (!content.includes('https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser')) {
      warnings.push(`${file}: body lacks direct Google Play link (note: CTA card includes it automatically)`);
    }

    const lowerBody = content.toLowerCase();
    for (const phrase of BANNED_PHRASES) {
      if (lowerBody.includes(phrase)) {
        errors.push(`${file}: contains banned AI/filler phrase "${phrase}"`);
      }
    }

    for (const claim of UNSUPPORTED_APP_CLAIMS) {
      if (lowerBody.includes(claim)) {
        errors.push(`${file}: contains unsupported claim "${claim}"`);
      }
    }

    const wordCount = content.replace(/[#*_`>|[\]()-]/g, ' ').trim().split(/\s+/).length;
    if (wordCount < 750) {
      errors.push(`${file}: body word count too thin (${wordCount} words, expected >= 750)`);
    }
  }

  for (const w of warnings) {
    console.warn(`[lint-blogs] WARN: ${w}`);
  }

  if (errors.length > 0) {
    fail(errors);
  }

  console.log(`[lint-blogs] PASS: Audited ${files.length} articles — all SEO metadata, word counts, single-H1 rules, internal links, and editorial standards passed.`);
}

run();
