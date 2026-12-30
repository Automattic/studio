---
title: "Split badge"
description: "The first screen is split down the middle into two halves, a photograph and either a second photograph or a flat color, and a large round badge sits exactly on the seam with the name, a line of text, and the button inside it. The seam runs on down the page: what follows leans on that center line."
compositions: "The composed sections use both sides of the center line."
---
Build: the hero is an `alignfull` two-column group with the grid layout in its markup, `gap: 0`, one viewport high, each half a cover block. The badge is a group with `aspect-ratio: 1`, `width: clamp(300px, 34vw, 500px)`, `border-radius: 50%`, a solid background, its content centered with generous padding, placed over the seam with `position: absolute`; its text is short enough to stay well inside the circle. Two later sections are split halves again, a picture on one side and content on the other, with the sides swapped and a small round element on the seam: a price, a year, an opening time, a round picture. Sections between them align a heading to one side of the center line and its content to the other. Inner pages open with a shorter split and a smaller badge holding their title.
Fallback: on mobile the halves stack and the badge sits on the horizontal seam between them.
