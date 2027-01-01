---
title: "Filmstrip"
description: "The first screen sets a wide text column against three tall photographs side by side, each narrower and starting lower than the one before, so the pictures arrive like frames of a film. The headline sits at the top of the column and the button alone at its foot. The strip of tall frames comes back down the page, running the other way."
compositions: "The composed sections stand between the filmstrips."
---
Build: the hero is a grid with the grid layout in its markup, about half for the text column and the rest for three image blocks in tracks of `1.4fr 1fr 0.7fr` with an 8px gap, filling one viewport with the header; each image is `object-fit: cover` and takes a larger `margin-block-start` than the one before. The text column is a flex column with `justify-content: space-between`, so the open space falls between the headline and the button. One or two later sections reuse the strip mirrored, on the left with the narrowest frame first, beside a short list or a quote. The three frames always show one subject from far to near: the room, the hands, the detail. Inner pages open with a single tall frame beside their title.
Fallback: the frames stay side by side under the text on mobile, at a shorter height, and keep their unequal widths.
