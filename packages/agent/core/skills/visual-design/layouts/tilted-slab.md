---
title: "Tilted slab"
description: "A photograph is cut as a leaning slab in the middle of the first screen while the picture inside it stays level, and a huge headline sits upright on it. Two small blocks of text wait in opposite corners. Every important picture below is cut at the same angle, and everything else stands straight."
compositions: "The composed sections stand straight, between the slabs."
---
Build: the hero is a group one viewport high; the slab is a cover block over the middle three quarters, cut with `clip-path: polygon(7% 12%, 100% 0, 93% 88%, 0 100%)`, so the picture and the text inside are never transformed. The headline is centered on the slab over a scrim, on two tight lines, clear of the slanted edges. The corner blocks sit at the top left and the bottom right, outside the slab: a line of text, and the button. Keep the polygon's angle in a custom property or one class and reuse it: one full-width slab halfway down the page and one near the end, with the lean reversed. Other pictures are plain rectangles. Leave the slanted corners empty rather than filling them. Inner pages open with a low, wide slab.
Fallback: on mobile the slab runs edge to edge with half the slant, and the corner blocks stack under it.
