---
title: "Ruled grid"
description: "The page is a visible grid: hairline rules run the full height and width of the site, every piece of content sits inside a cell, and nothing carries a background, so all structure comes from lines. Large cells hold the hero and images, small cells hold short facts, prices, or a line of copy, and empty cells stay empty and ruled."
---
Build: one full-width group per section (`"align":"full"`, with no `max-width` in CSS, so the rules reach both edges of the viewport) with the grid layout in its markup (`"layout":{"type":"grid","columnCount":6}`) and `gap: 0`, the gutter as padding inside the cells rather than a margin around the grid, every cell a group with `border-right` and `border-bottom` in the text color at 1px, spans via `grid-column`/`grid-row` for the hero and images, the outer wrapper with a matching `border-left`/`border-top`; the header is the first ruled row; no `background` on any cell.
Fallback: two columns on mobile with the rules kept.
