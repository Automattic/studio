---
name: need-for-speed
description: Run a frontend performance audit on a WordPress site and get actionable optimization recommendations.
user-invokable: true
---

# Performance Audit

Run a performance audit on a WordPress site to measure Core Web Vitals and page composition, then provide actionable recommendations.

## How to Run

1. Determine which site to audit. If the user hasn't specified, ask them or use the site from the current context.
2. Ensure the site is running (use `site_start` if needed).
3. Call `need_for_speed` with the site name and path (defaults to `/`).
4. Check that the result's `url`, `status` and `title` are the page's own. If visitors get a login, coming soon or maintenance page instead, call `need_for_speed` again with `signedIn: true`.
5. Analyze the results using the interpretation guide below.
6. Present a clear summary with specific, actionable recommendations. Give each Core Web Vitals metric its full name and what it means for a visitor, in a few plain words: many people don't know the abbreviations.

## Interpreting Results

### Core Web Vitals Thresholds

| Metric | What it means | Good | Needs Improvement | Poor |
|--------|---------------|------|-------------------|------|
| TTFB (Time to First Byte) | How long the server takes to start answering | < 800 ms | 800–1800 ms | > 1800 ms |
| FCP (First Contentful Paint) | When the first text or image appears | < 1800 ms | 1800–3000 ms | > 3000 ms |
| LCP (Largest Contentful Paint) | When the largest text or image on screen appears | < 2500 ms | 2500–4000 ms | > 4000 ms |
| CLS (Cumulative Layout Shift) | How much the page jumps around as it loads | < 0.1 | 0.1–0.25 | > 0.25 |

### Page Composition Benchmarks

- **DOM elements**: Concern if > 1500
- **Total page weight**: Concern if > 3 MB
- **Total requests**: Concern if > 80
- **Scripts**: Concern if > 20 scripts or > 500 KB total
- **Stylesheets**: Concern if > 10 stylesheets or > 200 KB total

## Common WordPress Recommendations

Based on the metrics, suggest specific actions:

- **High TTFB**: Enable page caching (e.g., `wp_cli: plugin install wp-super-cache --activate`), check for slow database queries, consider object caching.
- **High LCP / FCP**: Check for render-blocking CSS/JS, add lazy loading for below-the-fold images, defer non-critical scripts.
- **Large JS payload**: Identify heavy plugins from the scripts URL list, suggest deactivating unused plugins, check for jQuery dependency chains.
- **Large CSS payload**: Look for unused theme stylesheets, check for multiple Google Fonts loads.
- **Many HTTP requests**: Suggest reducing plugin count, enabling asset concatenation.
- **High CLS**: Check for images without explicit width/height dimensions, ads or dynamic content injection, web fonts causing layout shifts.
- **Large DOM**: Check theme template complexity, excessive nesting in block content, too many wrapper elements.

## Important Notes

- These are **synthetic measurements**. Focus on relative comparisons (before/after changes) rather than absolute values. On a local site, TTFB will be artificially low compared to production.
- A live site's result says who the page was measured as in `measuredAs`. As a `visitor`, it goes through the site's page cache: after a change, the first load can be the one that fills the cache, so measure twice and use the second. As an `administrator` (`wp-admin`, and private or coming soon sites), it skips the page cache and shows the toolbar, so tell the user the numbers are higher than visitors will get, and don't use them to judge a caching change.
- CLS is measured during page load only, not during user interaction.
- INP (Interaction to Next Paint) is not measured — it requires real user interaction patterns.
- Page weight may undercount if some resources report 0 transfer size (e.g., service worker cached resources).
