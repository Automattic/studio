---
title: "Blueprint"
description: "A working drawing pinned to the wall: thin pale lines on a deep drafting ground, a fine grid, dimensions with arrows, and notes in a drafting hand. Precise and curious. For architects, engineers, workshops, furniture makers, and hardware."
ground: "dark"
---
Palette: one deep drafting color for the whole page (classic cyanotype blue, or a deep green, plum, or brick as other copy processes gave), white and one pale tint of it for lines and text, and a single pencil color (red, orange, or yellow) for the note that matters.
Type: a condensed technical sans (Saira Semi Condensed at 600 or Chakra Petch) for headlines at `clamp(2.25rem, 5.5vw, 4.75rem)` with `line-height: 1.05`; body in Barlow at 1.0625rem/1.6; dimensions and notes in Share Tech Mono.
Surface: a fine two-step grid (24px and 120px) in white at 8–14%; no fills, shadows, or gradients.
Shapes: 1px solid and dashed lines, dimension lines with arrowheads, corner marks, and circles with center crosses; buttons are outlined and fill on hover.
Imagery: photographs turned into prints (`filter: grayscale(1) contrast(1.3)` with the ground color over them in `screen`), or line drawings of the real product with real measurements.
Motion: lines draw themselves once with `stroke-dashoffset` (900ms).
Avoid: invented measurements, a white section, filled cards, full-color photographs, decorative circuitry, monospace for paragraphs.
