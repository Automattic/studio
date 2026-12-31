---
title: "Risograph"
description: "Two or three spot inks run through a stencil printer: dots you can see, colors that overprint into a third, and plates that never quite line up. Cheerful, cheap in the best sense, and unmistakably printed. For print shops, bookshops, bakeries, festivals, and children's projects."
ground: "light"
---
Palette: an uncoated white paper and two inks, or three at most, that make a good third color where they overlap: fluorescent coral with a deep blue, green with pink, a warm red with teal ink. The darkest ink does all the text; there is no black.
Type: a friendly heavy display face (Bagel Fat One, Chango, or Rubik at 800) at `clamp(3rem, 9vw, 8rem)` with `line-height: 0.92`; body in Work Sans or Karla at 500, 1.0625rem/1.55, in the darkest ink.
Surface: flat ink with a fine speckle (an inline SVG `feTurbulence` noise at 5–8% opacity); overlaps use `mix-blend-mode: multiply`; no shadows.
Shapes: simple cut-paper forms that overlap; a second plate offset by 3 to 5px behind headlines and shapes; square or loosely rounded corners.
Imagery: photographs printed in one ink through a halftone (`filter: grayscale(1) contrast(1.3)` under a dot pattern, over a flat ink with `multiply`).
Motion: the two plates start apart and settle into register once (500ms); hover nudges them out again.
Avoid: full-color photographs, black, gradients, more than three inks, misregistered body text.
