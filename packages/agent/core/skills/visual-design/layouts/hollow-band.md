---
title: "Hollow band"
description: "A band of flat color crosses the first screen from edge to edge, and the name is cut out of it in letters as wide as the page, with a photograph showing through. The page around it is plain: a short statement on the left, a button on the right. Further down, a band with words cut out of it introduces the main parts of the page."
compositions: "The composed sections stand between the bands."
---
Build: the hero is one viewport high: the header, the band at 45–60% of the height as an `alignfull` group in a palette color, and a two-column row on one baseline below it. The heading fills the band's width on one line, in the heaviest display weight and sized in viewport units, and takes a photograph through its letters: `background: url(…) center / cover; background-clip: text; color: transparent`, with a solid `color` fallback. The photograph is darker than the band all over, or lighter all over, and busy enough to be recognized inside a letter. Two later bands, half as tall, cut out one or two words that name what follows, each with its own photograph, which then appears whole in the section below. Inner pages open with their title cut out of the same band.
Fallback: on mobile the name breaks into lines that each fill the width, and the row under the band stacks.
