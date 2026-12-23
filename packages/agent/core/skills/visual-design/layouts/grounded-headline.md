---
title: "Grounded headline"
description: "A photograph fills the first screen, its upper half left open, and everything heavy rests on the floor: a towering three-line headline at the bottom left and a small text with the button at the bottom right, both standing on the same line. Every section below is built from the ground up in the same way."
compositions: "The composed sections align their columns at the bottom."
---
Build: the hero is a cover block, `alignfull`, one viewport high, content aligned to the bottom, with a scrim that rises from the lower edge and leaves the middle of the picture clear. The headline breaks into three short lines at `clamp(3.5rem, 11vw, 10rem)` with a line height near 0.9; the right column is 260–340px. The two sit in a columns block or a grid with `align-items: end`, so their last lines share one baseline. Further down, every row of columns uses `align-items: end`: a tall picture beside a short text that sits at its foot, headings that rest on the rule under them, a list whose rows build up from the bottom. One more `alignfull` photograph near the end repeats the grounded headline with two lines. Inner pages open with a shorter photograph and their title on its floor.
Fallback: on mobile the headline keeps its three lines and the text follows it at the bottom of the photograph.
