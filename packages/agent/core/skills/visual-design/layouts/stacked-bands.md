---
title: "Stacked bands"
description: "The classic page: a full-bleed cover hero, then one full-width band per section stacked down the page, each band a different background from the one before it, each arranged for what it holds, so no two bands on a page share a structure. The header floats over the hero and the footer is the last band."
compositions: "Each composed section fills one band."
---
Build: hero as a cover block (`alignfull`, `min-height` around 80–100dvh) with the headline and call to action pinned center-left over a scrimmed image, never centered; every following section an `alignfull` group with its own palette background and block padding of roughly 6–8rem, alternating light and dark or two light tones so consecutive bands never share a background; inside each band an `alignwide` group arranged for its content; `settings.layout.contentSize` 760px and `wideSize` 1240px in `theme.json` so bands run edge to edge while their contents stay on the wide grid; the header floats over the hero with a transparent background, so its text and logo must contrast with the hero image and its scrim; the footer is the last band.
Fallback: columns stack in source order below 782px; the hero keeps its `min-height` but drops to 70dvh on short screens.
