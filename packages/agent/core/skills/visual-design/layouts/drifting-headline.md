---
title: "Drifting headline"
description: "One photograph fills the first screen, and a three-line headline drifts across it, each line starting further right, until a short text and a button land in the lower right corner. The eye crosses the picture from corner to corner. The pages below keep the same diagonal: what opens at the top left is answered at the lower right."
compositions: "The composed sections stand between the full-width photographs."
---
Build: the hero is a cover block, `alignfull`, one viewport high, with a scrim that keeps every headline line readable. The headline is one heading with a `span` per line, indented by 0, 18%, and 36% of the wide width; the text and button sit in a narrow group aligned to the bottom right (`align-self: flex-end`). Lines may arrive one after the other, 120ms apart. Once or twice down the page another `alignfull` photograph returns with a two-line drifting heading and its text in the opposite corner; plain sections put the heading at the top left and what it introduces lower on the right. Inner pages open with a shorter photograph and a two-line drift.
Fallback: the indents shrink to 0, 8%, and 16% on mobile, and the text sits under the headline.
