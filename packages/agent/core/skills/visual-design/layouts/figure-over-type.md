---
title: "Figure over type"
description: "Two enormous words fill the first screen as one block, and a single cutout figure, a person or an object, stands in front of them and covers part of a letter, so the picture and the type are one thing. A quiet row at the foot holds the text and the button. Other cutout figures step over the edges of sections further down."
compositions: "The composed sections stand between the figures."
---
Build: generate the figure as a cutout on a transparent background, whole, with light that suits the page. The heading takes one word per line at `clamp(5rem, 19vw, 18rem)` with a line height near 0.82; the image block overlaps its lower right (`grid-area: 1 / 1` for both in one grid group, the figure with `z-index: 1` and aligned to the end), as tall as the two lines, covering at most a third of one letter so the words stay readable. The figure may cross the line above the foot row. Two later sections let another cutout break their edge: it stands on the rule between two sections, or leans out of a color field over its border, with `margin-block-start` negative and no text under it. Other photographs are plain rectangles. Inner pages open with their title at half the size and one figure.
Fallback: on mobile the words fill the width and the figure stands under them, still touching the last line.
