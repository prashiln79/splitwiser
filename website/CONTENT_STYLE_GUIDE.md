# Tapit Blog Editorial & SEO Style Guide

Reference workflow for creating articles under [`content/blogs/`](content/blogs/). Full agent instructions live in [`.agent/skills/tapit-seo-blog-writer/SKILL.md`](../.agent/skills/tapit-seo-blog-writer/SKILL.md).

## Checklist Before Saving a New Markdown Article

1. **Search Intent First:** Pick one clear primary problem faced by Indian readers (`₹` context, UPI habits, PG/flat life, family expenses, trips).
2. **Metadata Targets:**
   - `seoTitle`: **≤ 60 characters** (renders directly inside `<title>`).
   - `description`: **145–160 characters** summarizing clear reader payoff.
   - `primaryKeyword`, `secondaryKeywords`, `suggestedImageConcept`, `coverAlt`, `internalLinks`, `socialDescription`, `faqs`.
3. **Heading Discipline:** Start Markdown body sections with `##` and `###` only. The Angular article template renders the sole `<h1>` directly from `title`.
4. **Prose Over Mechanical Bullets:** Use short 2–4 line paragraphs and Markdown tables for rupee math or tool comparisons rather than long bold-prefixed bullet dumps.
5. **Contextual Tapit Mention:** Highlight only verified Tapit features (zero ads, Android Google Play, offline SQLite, 6 split modes, Simplify Debts, Personal isolation, group budgets) and link cleanly to `https://play.google.com/store/apps/details?id=com.prashiln79.splitwiser`.
6. **Run Verification:** Execute `npm run lint:blogs && npm run build:gh-pages && npm run verify:ssg`.
