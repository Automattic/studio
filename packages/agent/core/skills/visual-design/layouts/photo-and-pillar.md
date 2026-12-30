---
title: "Photo and pillar"
description: "Two thirds of the first screen is one photograph that nothing covers: no words, no scrim, no button. Everything the site has to say stands in a tall pillar beside it, spread from top to bottom, with the name in large letters at the middle. Pictures stay untouched on every page, and words always stand next to them behind a hard edge."
compositions: "The composed sections keep words and pictures apart, with a hard edge between them."
---
Build: the hero is an `alignfull` grid, `grid-template-columns: minmax(0, 2fr) minmax(320px, 1fr)`, `gap: 0`, one viewport high. The photograph is an image block with `object-fit: cover` that reaches the top, left, and bottom edges. The pillar has a solid background and three parts with `justify-content: space-between`: the navigation, the name on two tight lines with a short text, and one full-width ruled link as the action. The pillar may slide in once on load. Further down, large photographs are always shown whole and bare, `alignfull` or against one edge, and their words stand beside or below them in a block that meets the picture without a gap; the pillar changes sides and may be low and wide. No text ever sits on a photograph anywhere on the site. Inner pages open with a narrower photograph and the pillar.
Fallback: on mobile the photograph takes 60dvh and the pillar follows it at full width.
