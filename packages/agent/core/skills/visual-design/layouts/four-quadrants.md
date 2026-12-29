---
title: "Four quadrants"
description: "Two thin lines cross in the middle of the first screen and make four equal quarters that hold very unequal things: the name, a photograph, a massive headline, and a short list of links, read in a Z. The cross comes back down the page, with one quarter always left to a single picture."
compositions: "The composed sections stand between the crosses, on the same center line."
---
Build: the hero is an `alignfull` group with the grid layout in its markup (`"layout":{"type":"grid","columnCount":2}`), two equal rows, `gap: 0`, one viewport high including the header, which shares the first row. The lines are single borders on the quarters, a 1px hairline. The name sits small at the top left, the photograph fills the top right to its edges, the headline fills the bottom left with one word per line, and the links rest at the bottom right as three rows with a rule between them. Two later sections are crosses of the same size with the parts in other quarters: a quote in the largest type, a price list, a map, one picture filling its quarter. One quarter may stay almost empty. The sections between keep the vertical line at 50% as their split. Inner pages open with the top half of the cross only.
Fallback: on mobile the quarters stack in reading order with the lines between them, and the photograph comes after the name.
