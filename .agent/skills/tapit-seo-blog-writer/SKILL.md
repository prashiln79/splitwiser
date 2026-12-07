---
name: tapit-seo-blog-writer
description: Writes, audits, and packages human-sounding, SEO-optimized Markdown blog articles for Tapit – Split Expenses (Android) with verified facts and required website metadata.
---

# Tapit – Split Expenses Expert SEO Blog Writer

Use this skill whenever writing, editing, or auditing blog posts in `website/content/blogs/`.

## 1. Ground Truth & Accuracy Rules
- **App:** Tapit – Split Expenses (`com.prashiln79.splitwiser`)
- **Play Store URL:** `https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser`
- **Verified Features ONLY:**
  - Free forever on Android (`₹0`, zero daily caps, zero ads).
  - 6 split modes (`Equal`, `Exact`, `Percentage`, `Shares`, `Adjustments`, `Itemized` with proportional GST/tax & tip) + multi-payer support.
  - Integer minor-unit (paise/cents) rounding so group totals reconcile to exact zero.
  - Simplify Debts + manual settlement logging (`Settle Up`).
  - Offline-first SQLite storage + automatic Cloud Firestore sync.
  - Group templates (`Home`, `Trip`, `Couple`, `Family`, `Friends`, `Work / Team`) with 6-character code & QR invites, plus 1-on-1 friend balances and Guest Mode.
  - Isolated **Personal** mode, Monthly Statistics (`All` / `Shared` / `Personal` with 6-month trend bars and category/subcategory donut charts), Group Budgets with 75%/90%/100% alerts, shared expense comments, inline custom categories, multi-currency isolation + manual conversion logs, on-device category prediction, receipt photos via Android `PickVisualMedia` system photo picker, CSV/text export, PIN & biometric lock, Light/Dark themes, and 8 languages.
- **Explicit Non-Claims (NEVER state Tapit has these):**
  - Not available on iPhone / iOS App Store.
  - Does NOT read bank SMS messages or OTPs.
  - Does NOT execute UPI / bank payments inside the app.
  - Does NOT perform automatic OCR receipt scanning.
- **Research Rule:** Verify current competitor pricing, limits, and features with `search_web` before writing comparison tables. Never invent search volumes, traffic numbers, user reviews, or unverified competitor behaviors.

## 2. Human Writing & Editorial Standards
1. **Audience:** Indian friends, roommates, hostel/PG students, couples, families, group travellers, and household budgeters.
2. **Voice:** Natural, conversational, practical simple English using real Indian Rupee (`₹`) scenarios. Write paragraphs that read cleanly even if the user never downloads Tapit.
3. **Structure:** Short paragraphs (2–4 sentences), logical `<h2>` and `<h3>` sections (body starts at `<h2>` because the Angular template renders `<h1 >` from frontmatter `title` — strictly one `<h1>` per page).
4. **Anti-AI Rules:**
   - Avoid robotic bullet overuse — explain nuanced points in clear narrative prose and reserve lists/tables for genuine step-by-step instructions or numerical comparisons.
   - Banned filler phrases: `"In today's fast-paced world"`, `"delve into"`, `"game-changer"`, `"revolutionize"`, `"say goodbye to"`, `"hassle-free solution"`.
   - No repetitive concluding summaries that re-list every earlier heading. End cleanly with the most actionable takeaway + a contextual Tapit mention.

## 3. Required Frontmatter Schema (`website/content/blogs/<slug>.md`)
Every article MUST provide all fields below:
- `title`: Reader-facing headline (`<h1>`).
- `seoTitle`: Concise `<title>` tag (`<= 60` characters including brand when helpful).
- `description`: SERP meta description (`145–160` characters).
- `slug`: Kebab-case URL slug matching filename.
- `date` & `updatedAt`: ISO `YYYY-MM-DD`.
- `author`: `Prashil Wadkar`
- `category`: One of `App Comparisons`, `Guides`, `Travel & Trips`, `Roommates & Home`, `Household & Budgeting`, `Students & PG`, `Couples Finance`.
- `primaryKeyword`: Single core target query.
- `secondaryKeywords`: Array of 3–5 related long-tail queries.
- `tags`: Concise UI chips.
- `coverImage`: Valid path under `website/public/` (e.g., `images/tapit-feature-banner.jpg` or bespoke asset).
- `suggestedImageConcept`: Detailed art direction prompt/brief for editorial or custom hero illustration.
- `coverAlt`: Descriptive accessibility & image-SEO alt text.
- `internalLinks`: Array of internal routes linked inside the Markdown body (e.g., `/features`, `/blog/...`).
- `socialDescription`: Engaging Open Graph / Twitter share blurb (`110–180` chars).
- `ctaHeading` & `ctaDescription`: Contextual Tapit Play Store CTA matching the article topic.
- `faqs`: Array of `{ question, answer }` rendered on-page and emitted as `FAQPage` JSON-LD.

## 4. Verification Workflow After Writing
From `website/`:
```bash
npm run lint:blogs
npm run build:gh-pages
npm run verify:ssg
```
Never publish an article that fails any linter or SSG check.
