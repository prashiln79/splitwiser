# Tapit – Split Expenses Website & Blog

Marketing website and SEO blog for **Tapit – Split Expenses** (`com.prashiln79.splitwiser`), built independently inside `website/` using **Angular 20 Static Site Generation (SSG)**, **Tailwind CSS v4**, and a **build-time Markdown pipeline**.

Live Android app: [Google Play Store](https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser)

## Architecture Overview

- **Zero impact on the Android app:** Everything lives inside `website/` plus `.github/workflows/deploy-website.yml`. Root `src/`, `package.json`, and `app.json` remain untouched.
- **Prerendered HTML (SSG):** Every route (`/`, `/about`, `/features`, `/blog`, all `/blog/:slug` guides, `/privacy-policy`, `/contact`, `/delete-account`, `/download`, `/404`) compiles into full static HTML inside `dist/tapit-web/browser/`.
- **Build-time Markdown pipeline:** `scripts/generate-content.mjs` compiles `content/blogs/*.md` (YAML frontmatter + Markdown) into `src/app/data/generated-blogs.ts`, updates `public/sitemap.xml` and `public/robots.txt`, computes Table of Contents heading anchors, estimates reading time, and matches top-3 related posts automatically.
- **Legacy Play Store compatibility:** `scripts/postbuild-gh-pages.mjs` creates `.nojekyll`, `404.html`, `privacy-policy.html`, and `delete-account.html` so existing links on Play Console keep working seamlessly.

## Local Development

```bash
cd website
npm install
npm start
```

Open `http://localhost:4200`. Any edits to Markdown files in `content/blogs/` regenerate via `npm run generate:content`.

## Production Build & Verification

### Build for GitHub Pages Project Subpath (`https://prashiln79.github.io/splitwiser/`)

```bash
cd website
npm run build:gh-pages
npm run verify:ssg
```

### Build for a Custom Domain at Root (`/`)

If you later attach a custom domain (for example `https://tapitapp.in`), update `SITE_ORIGIN` and run:

```bash
cd website
SITE_ORIGIN=https://your-custom-domain.com npm run build:root
npm run verify:ssg
```

*(Also update `build:root` and `base-href` in `.github/workflows/deploy-website.yml` when moving off `/splitwiser/`.)*

## Adding New Blog Articles

1. Create a new `.md` file inside `website/content/blogs/<slug>.md`.
2. Add the required YAML frontmatter:
   - `title`, `seoTitle`, `description`, `slug`, `date`, `updatedAt`, `author`
   - `category`, `tags`, `keywords`, `coverImage`, `coverAlt`
   - `ctaHeading`, `ctaDescription`, `faqs` (`question` + `answer` list)
3. Run `npm run build:gh-pages && npm run verify:ssg` — Angular automatically discovers the new slug, prerenders `/blog/<slug>/index.html`, adds it to `sitemap.xml`, wires up related posts, and generates `BlogPosting`, `BreadcrumbList`, and `FAQPage` JSON-LD schemas.

## Analytics & Search Console Setup

Placeholders sit ready inside `website/src/index.html`:

- **Google Search Console:** Uncomment `<meta name="google-site-verification" content="REPLACE_WITH_GSC_VERIFICATION_CODE">` and insert your DNS/HTML verification token, then submit `https://prashiln79.github.io/splitwiser/sitemap.xml` inside Google Search Console.
- **Google Analytics 4 (GA4):** Uncomment the `gtag.js` snippet inside `website/src/index.html` and replace `G-XXXXXXXXXX` with your Measurement ID.

## Activating GitHub Pages Deployment

1. Push `website/` and `.github/workflows/deploy-website.yml` to your `main` branch on GitHub.
2. Open **GitHub Repository Settings → Pages**.
3. Under **Build and deployment → Source**, switch from *Deploy from a branch* to **GitHub Actions**.
4. Future commits affecting `website/` will automatically build, run `verify:ssg`, and deploy to `https://prashiln79.github.io/splitwiser/`.
