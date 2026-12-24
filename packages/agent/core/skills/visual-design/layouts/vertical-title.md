---
title: "Vertical title"
description: "The name stands upright along the left edge, turned on its side and as tall as the first screen, like a sign on a building. A photograph fills the space to its right, over a slim row with a line of text and the button. Each main section further down has its own upright title in the same place."
compositions: "The composed sections fill the space to the right of the upright titles."
---
Build: the page is one grid shared by every section, `grid-template-columns: clamp(72px, 14vw, 220px) minmax(0, 1fr)`, with one rule between the two columns from top to bottom. The hero heading uses `writing-mode: vertical-rl; transform: rotate(180deg)` and is sized in viewport height, `font-size: min(13vw, 15vh)`, so it fills the column without being clipped; long names break into two upright lines. The photograph reaches the top and right edges, and the row under it holds the text and the button on one baseline. Below, the upright section titles use one smaller size and are `position: sticky; top: 2rem` within their section, while the content scrolls on the right. Titles stay real headings in the right order. Inner pages repeat the hero with their own title and a lower photograph.
Fallback: on mobile titles turn horizontal above their content, except the name in the hero, which stays upright beside a narrow photograph.
