---
title: "Earthy organic"
description: "Grown rather than made: a white ground, deep olive and moss fields, a berry accent, arches and blob shapes painted in strong color, a humanist serif with weight, saturated photography of plants and materials, and a fine grain only where it is dark. Natural, but with real contrast — leaves in sunlight and shade, not beige on beige."
---
Palette: white `#ffffff` as the light ground, deep olive `#2f3a2a` on at least one full section (the story or the footer), moss `#5f6f52` as a section field, leaf `#9bb26b` as a supporting tone, berry `#8c2f4b` as the accent for buttons and links, bark `#2b2a24` for text on white and white for text on the deep ground.
Type: a humanist serif with weight (Lora at 600, Gloock, or Young Serif) for headlines at `clamp(2.5rem, 6.5vw, 5.5rem)`, `line-height: 1.05`, upright throughout; body in a humanist sans (Karla or Work Sans) at 1.0625rem/1.6.
Surface: flat white; the deep sections carry a fine grain (an SVG `feTurbulence` noise as a CSS `background-image` at 3–4% opacity), the light ones none; no drop shadows; borders in bark at 15% opacity.
Shapes: arches (`border-radius: 999px 999px 0 0`) on images and cards and one large moss arch behind the hero image, blobs (`border-radius: 60% 40% 55% 45% / 50% 60% 40% 50%`) painted in moss, leaf, or the deep ground and never in a tint of the page background; large radii on buttons.
Imagery: natural-light photography of plants, materials, hands, and food with a rich green-leaning grade (`filter: saturate(1.15) contrast(1.05)`), cropped into arches or blobs; images sit on the white ground or bleed into the deep sections.
Motion: gentle 500ms fades on scroll; blob accents drift very slowly; hover deepens the berry.
Avoid: terracotta, clay, sand, cream, or beige, cool grays, sharp corners, neon, heavy sans headlines, a page with no dark section, accent colors used only on hover, desaturated photos.
