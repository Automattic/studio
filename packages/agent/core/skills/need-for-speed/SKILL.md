---
name: need-for-speed
description: Diagnose page speed on mobile and desktop, then make and verify requested performance improvements.
user-invokable: true
---

# Performance audit

## Measure first

1. Use the active site and requested page (default `/`). Resolve ambiguity before testing. Start a stopped local site with `site_start`. Keep live work on the active server under its live-site instructions.
2. Call `need_for_speed` with the site, path and `viewport: "all"` unless the user requested one size. Keep the results in this chat as the baseline. For follow-up fixes, reuse it only for the same unchanged page and conditions.
3. These are synthetic page loads without device or network throttling. Name the page and environment. Load-time CLS misses later interactions. INP and real visitor experience are unknown. Never invent a Lighthouse score. If a viewport fails, keep the successful result and explain the gap. If the page could not be measured, resolve that before optimizing.

## Optional public PageSpeed check

When the user asks for Google PageSpeed Insights and `pagespeed_insights` is available, call it for the exact public page they mean. For a local copy, use `site_connected_remote_sites` to find the corresponding production URL if needed. Ask which page if ambiguous. Never submit private, staging, preview, admin or signed URLs. The tool shows its own one-time approval for mobile and desktop together. Do not ask twice or send a URL by other means. If unavailable, declined or rate limited, continue with the built-in measurements and explain the limitation. You can also use a report the user attached.

Keep Google's lab scores and opportunities separate from the built-in audit. A local edit cannot improve the deployed page until published. Never publish to get a score. When the tool is available for a public site, mention this optional check when it could clarify a production-only issue.

## Diagnose and offer fixes

- Lead with what visitors would notice. Prioritize the largest measured problems. LCP over 2.5 s and CLS over 0.1 are useful warning signs. Inspect the rendered page and the relevant WordPress block, template, stylesheet or enqueue code to verify the cause.
- Check when the LCP image is discovered, its size, lazy loading and fetch priority. For text, investigate fonts and blocking styles. Check the biggest burst of shifts for missing dimensions, late layout CSS or injected content. A change elsewhere may have moved those elements.
- Use blocking flags, owner paths, bytes and timings to investigate scripts, styles and third parties. Asset lists are bounded. Cross-origin or cached sizes may be missing. A slow download alone does not prove blocking or expensive execution.
- A bare command or audit request is read-only. Summarize the baseline and proposed fixes. Unless the user requested a report only, offer “Apply fixes” and “Keep report only” through `AskUserQuestion` when available, otherwise ask in chat. Stop on refusal or skip. If no useful fix is evident, say so.
- If the user already requested optimization or accepted the fixes, proceed without another general question. Follow the active site's normal editing and approval rules, including `confirm_action` when applicable.

## Optimize and verify

1. Before editing, capture the original appearance with `take_screenshot` at the measured sizes (`viewport: "all"` for both). Use `inspect_design` for rendered layout checks when the model cannot view images.
2. Apply targeted, reversible changes to the verified causes. Preserve design, navigation, forms, tracking and consent behavior. Do not disable plugins, strip analytics, install caching plugins or defer every script as a shortcut. Leave external service changes as recommendations unless explicitly requested. Never edit WordPress core.
3. Check the same page at the same sizes again, visually compare with the baseline and exercise affected behavior where possible. Correct or undo regressions in your edits. Rerun `need_for_speed` with the original arguments on the final page. Repeat noisy measurements before attributing small differences to the change.
4. Explain what changed and show a compact Markdown table in the user's language with **Metric**, **Before** and **After** columns. Use one row per viewport and metric, including LCP and CLS at each measured size, plus relevant changes in bytes, requests or timings. Use the actual tool values with consistent units. Mark missing values unavailable. Report regressions, inconclusive results and unchecked behavior honestly. Finish with any remaining high-impact issue.
