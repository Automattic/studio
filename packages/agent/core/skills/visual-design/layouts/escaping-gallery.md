---
title: "Escaping gallery"
description: "Text keeps to a tidy column while the pictures refuse to stay on the page: on the first screen a row of tall photographs starts mid-page and runs off the right edge, the last one cut by the screen. Every group of pictures below leaves the page on one side, and the side changes."
compositions: "The composed sections keep their text in the column, and their pictures run off one edge."
---
Build: the hero is a grid with the grid layout in its markup: a text column of about 40% aligned to the site's wide width, and a gallery that starts beside it and reaches past the viewport edge (`margin-inline-end: calc(50% - 50vw)`). The gallery is a flex row of three to five image blocks of one height and different widths, `overflow-x: auto` with `scroll-snap-type: x proximity` and a visible focus ring, so the cut picture can be scrolled into view; the page itself never scrolls sideways (`overflow-x: clip` on the wrapper). Below, every photograph or row of photographs touches exactly one edge of the viewport, alternating left and right, while text stays on the opposite side of the wide width. Inner pages open with a title and one photograph that leaves the page.
Fallback: on mobile the text comes first and each gallery stays a scrolling row that starts at the margin and runs off the right edge.
