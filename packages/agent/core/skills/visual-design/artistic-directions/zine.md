---
title: "Zine"
description: "Cut and pasted: a white ground, torn-paper scraps in kraft and two loud colors, photographs with rough edges, stickers, stamps, and tape, three clashing typefaces — a heavy grotesk, a typewriter mono, a marker hand — and hand-drawn arrows around the words that matter. Every element looks made by hand and stuck down slightly crooked, whatever the page structure. For creative studios, festivals, record labels, cafés, and brands with a point of view."
ground: "light"
---
Palette: white `#ffffff` as the desk, black `#111111` for ink, kraft `#d9c3a5` for paper scraps only, never a ground, and two loud colors — red `#e0301e` and blue `#1f3bd6`, or pink `#ff4fa3` and yellow `#ffd21f` — for stickers, highlighter strips behind key words, and one full-color section.
Type: three faces with strong contrast — a heavy grotesk (Archivo Black or Anton) for headlines at `clamp(3rem, 10vw, 9rem)`, a typewriter mono (Courier Prime or Special Elite) for labels and captions, and a marker hand (Permanent Marker or Caveat) for annotations and arrows; body in a plain grotesk at 1rem/1.5; a headline may change size and face between its lines.
Surface: flat white with a faint paper grain (an inline SVG `feTurbulence` noise at 3% opacity); scraps in kraft or a loud color with torn edges (`clip-path: polygon(...)` with 8–12 irregular points) and a hard 2px offset shadow; "tape" as short rotated strips of `rgb(255 255 255 / 0.5)` across image corners; a highlighter strip is a `linear-gradient` under the text, slightly skewed.
Shapes: individual elements sit slightly crooked (`transform: rotate(-3deg)` to `rotate(4deg)`) — a label, a sticker, an image, never a whole section; circular sticker badges with a thick white border; rubber-stamp outlines around dates and prices; hand-drawn SVG arrows and circles around key words.
Imagery: photographs with rough torn edges, or in high-contrast black-and-white with one loud color overlaid (`mix-blend-mode: multiply`); photocopy and halftone textures welcome; illustrations look drawn in marker.
Motion: stickers rotate 6° on hover; scraps drop in with a 300ms fall from above on first view (off under reduced motion); a text marquee in the mono face; nothing smooth or slow.
Avoid: cream grounds, rounded containers, soft shadows, gradients, a single typeface, everything perfectly straight, muted colors.
