---
title: "Monochrome hue"
description: "One color, the whole site: a single saturated hue — Klein blue, poppy red, forest green — as the ground of most sections, its tints and shades doing everything a palette normally does, type in the hue's darkest shade or in white, and no second color anywhere, photographs included. Striking and unmistakable; the color becomes the brand. For studios, launches, fashion, and any business that owns a color."
ground: "light"
---
Palette: one hue the business can own, and preferably one its neighbors would not think of, in a four-step ladder: the field at full strength, a very dark step for text on tints, a light tint for resting sections, and a paler one used occasionally, plus white for text on the field. Any hue works (cobalt, poppy, forest, magenta, tangerine, teal) if the field is saturated and dark enough to carry white text; where the hue is naturally light, text on the field takes the dark step instead. The field covers at least half the page; black is never used.
Type: one grotesk with presence (Archivo, Instrument Sans at 600, or Schibsted Grotesk) for headlines at `clamp(2.75rem, 8vw, 7rem)` with `letter-spacing: -0.03em` and `line-height: 0.95`; body at 1.0625rem/1.55 in white on the field or deep on tints.
Surface: flat fields in the four steps; no shadows, no gradients; sections are separated only by a change of step; buttons are white on the field and field-colored on tints.
Shapes: square corners, or one large radius used everywhere — pick one; a single large circle or half-circle in the tint as the only shape; 1px rules in the deep at 25% opacity.
Imagery: photography duotoned into the hue (`filter: grayscale(1)` under a field-colored overlay with `mix-blend-mode: multiply` or `screen`) so nothing on the page breaks the monochrome; icons in the deep or white.
Motion: instant hover inversions (white and field swap); a 500ms fade on scroll; nothing else.
Avoid: a second hue anywhere including photographs, black text, gray, cream, gradients, the hue used only as an accent on white.
