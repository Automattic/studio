---
title: "Mosaic backdrop"
description: "A mosaic of photographs in very different sizes covers the whole first screen, edge to edge, and a single calm panel floats in the middle with the headline, a line of text, and the buttons. The patchwork returns once more down the page, around another panel."
compositions: "The composed sections stand between the two mosaics."
---
Build: the hero is an `alignfull` group with the grid layout in its markup (`"layout":{"type":"grid","columnCount":12}`), one viewport high, with a 4–6px gap and five to seven image blocks that fill every cell through `grid-column` and `grid-row`; one picture takes about a quarter of the area and no two are the same size. The panel is a group of 420–560px with a solid background, centered over the grid in the same cell area with `z-index: 1`; the pictures keep their subject in the part the panel leaves visible. The pictures change in scale: a wide view, a pair of hands, a close detail. A later section repeats the mosaic lower and with other proportions, with the panel off center and holding the contact details or a quote. The sections between are quiet, with one picture each at most.
Fallback: on mobile the mosaic becomes two columns above the panel, and the panel overlaps its last row.
