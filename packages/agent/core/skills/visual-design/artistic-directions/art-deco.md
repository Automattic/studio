---
title: "Art Deco"
description: "A 1920s grand-hotel feel: a deep dark ground, fine metal lines and lettering, a tall condensed display face, sunburst and fan motifs, stepped frames, and symmetrical composition. Luxury through geometry and metal rather than photography."
ground: "dark"
---
Palette: a very dark ground with a jewel color in it (emerald, sapphire, aubergine, oxblood, or near-black), one pale metal for rules and headlines (silver, platinum, nickel, or a soft copper), a lighter tint of that metal for text, and one jewel accent used sparingly. Choose stone and metal together, as a jeweler would for this house.
Type: a tall condensed or geometric display face (Cinzel, Marcellus, Poiret One, or Josefin Sans) for headlines in uppercase with `letter-spacing: 0.12–0.2em`; body in a quiet serif (Cormorant or EB Garamond) or a light geometric sans at 1.0625rem/1.6.
Surface: flat dark ground; the metal as flat color, or a subtle metallic gradient (a `linear-gradient` between a light and a mid tone of it) on rules and frames only; no drop shadows.
Shapes: double hairline frames (a `border` plus an offset `outline`), stepped corners via `clip-path`, a sunburst behind the hero from `repeating-conic-gradient`, chevron dividers; strict horizontal symmetry with centered headlines.
Imagery: photography desaturated and tinted toward the ground (`filter: grayscale(1) sepia(0.3)`) under a dark scrim, or replaced by pattern; framed images carry a 1px border in the metal.
Motion: the sunburst fades in on load (1200ms); the rules draw in on scroll; hover brightens the metal.
Avoid: rounded corners, light backgrounds, heavy sans body text, bright saturated colors.
