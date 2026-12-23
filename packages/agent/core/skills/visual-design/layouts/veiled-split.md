---
title: "Veiled split"
description: "One photograph covers the whole first screen and dissolves from clear on the left to a solid color on the right. A thin vertical line marks where it turns: the picture alone on one side, the name, text, and button on the other. Each main section below has the same line, with a picture that fades into the page beside it."
compositions: "The composed sections stand between the veiled photographs, on the same vertical line."
---
Build: the hero is a cover block, `alignfull`, one viewport high, with a gradient overlay from a palette color at 10% to the same color at 96% (`linear-gradient(90deg, …)`), solid from the vertical line on, so the text has full contrast. The content is a two-column group with the grid layout in its markup at about 55/45 and a 1px rule between the columns: the left one stays empty but for one caption at the bottom, the right one holds the name, the text, and the button. The line grows downward once on load. Two later sections repeat the veil over a wide photograph, fading the other way and into the color of the page. The sections between keep the line's position as the edge their columns share. Inner pages open with a shorter veil and their title.
Fallback: on mobile the gradient turns to run downward: the picture above, the text on the solid color below, and the line becomes horizontal.
