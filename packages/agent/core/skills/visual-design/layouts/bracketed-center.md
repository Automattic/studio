---
title: "Bracketed center"
description: "Two slim columns of stacked photographs frame the first screen on the left and the right, like the sides of a viewfinder, and the wide field between them holds the name, a line of text, and the button. The brackets show things up close, one per picture. Pairs of pictures go on framing the important sections from both sides."
compositions: "The composed sections stand in the center field, between the bracketed ones."
---
Build: the hero is an `alignfull` grid, `grid-template-columns: minmax(120px, 1fr) minmax(0, 4fr) minmax(120px, 1fr)`, `gap: 0`, one viewport high including the header, which sits inside the center field. Each bracket is a group of three image blocks that share the height (`flex: 1; min-height: 0; object-fit: cover`), flush with each other and with the screen edges; the six pictures are close-ups of what the site is about, each a different thing. The center has a solid background, a large headline aligned left, and a foot row with two or three plain facts. Two later sections are framed again with one tall picture on each side and a quote, a form, or a price list between them. Everything unframed keeps to the width of the center field. Inner pages open with one picture on each side of their title.
Fallback: on mobile the brackets become a row of three square pictures above the text and a row of three below it.
