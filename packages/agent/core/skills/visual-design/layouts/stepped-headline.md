---
title: "Stepped headline"
description: "The headline is cut into three short lines, each on its own filled strip and each set further right than the last, so the words walk down the first screen like stairs. A slim rail holds the left edge, and the text and button close the diagonal at the lower right. The same three steps set where everything on the page begins."
compositions: "The composed sections start on one of the three steps."
---
Build: define the steps once in `style.css` (`--step: clamp(1.5rem, 7vw, 7rem)`) and use only 0, 1, and 2 steps of indent across the site. Each headline line is an inline-block `span` in one heading, with a background from the palette and a tight padding, `margin-inline-start: calc(var(--step) * n)`, and the lines touching. The rail is a narrow column with one rule and the site name turned with `writing-mode: vertical-rl`. The foot of the hero is a two-column row: the supporting line on the third step, the button at the far right. Further down, one list or set of features climbs the same stairs, one item per step, and the closing section repeats the filled strips with two lines. Inner pages title themselves with one or two strips.
Fallback: the step shrinks to 1rem on mobile, the rail goes, and the strips wrap within the screen.
