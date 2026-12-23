---
title: "Angular editorial"
description: "A 1980s style magazine with an attitude: narrow squared-off lettering, hard slashes, thick bars against hairlines, and black-and-white portraits with bite. Sharper and cooler than a zine, with every edge ruled. For fashion, clubs, barbers, record labels, and design shops."
ground: "light"
---
Palette: white, black, and one sharp color with no softness in it (a cold red, an electric blue, a hard green), used in blocks and slashes. A steel gray may stand in for white on one section.
Type: a narrow, squared display face (Unica One, Saira Extra Condensed, or Six Caps) at `clamp(3.5rem, 11vw, 9rem)` with `letter-spacing: -0.03em` and `line-height: 0.85`, capitals and lowercase mixed on purpose; body in Barlow or Archivo Narrow at 1rem/1.5.
Surface: flat; glossy black fields against white; no shadows, no texture.
Shapes: slashes and notched corners cut with `clip-path`; bars of 12px and more next to 1px rules; symbols built from triangles and arrows, one per section at most.
Imagery: studio portraits and objects in hard black and white (`filter: grayscale(1) contrast(1.35)`), cropped tight, one edge cut at an angle.
Motion: a slash wipes across an image as it enters (300ms); hover shifts a bar by its own width.
Avoid: rounded corners, soft colors, script or serif faces, paper grain, tilted headlines.
