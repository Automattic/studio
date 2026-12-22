---
title: "Monument corner"
description: "A pale, quiet photograph covers the first screen and its center is left open. The name fills the bottom left corner in enormous letters pressed to the floor, and the bottom right corner answers it with a small ruled panel of facts and the button. The contrast between one huge thing and one small, precise thing runs through the page."
compositions: "The composed sections pair one very large element with one small one."
---
Build: the hero is a cover block, `alignfull`, one viewport high, over a photograph with a lot of plain surface: a wall, a sky, a cloth. The headline takes two short lines at `clamp(4rem, 14vw, 13rem)` with a line height near 0.85, aligned to the bottom left. The panel is 240–300px, with a rule above it and three or four rows of a name and a value (`justify-content: space-between`) at a comfortable reading size, then the button at full width; the facts are ones the site really has. Below, every section sets one monumental element, a word, a number, or a picture, against one compact ruled block in the opposite corner, and leaves the space between them empty; the corners swap from section to section. Inner pages open with their title at the same scale on a plain background.
Fallback: on mobile the headline spans the full width and the panel sits under it.
