---
title: "Art Deco"
description: "A 1920s grand-hotel feel: a deep dark ground, gold lines and lettering, a tall condensed display face, sunburst and fan motifs, stepped frames, and symmetrical composition. Luxury carried by geometry and gilt."
theme: {"palette": {"Near-black": "#0f0f14", "Emerald": "#0e2f2a", "Navy": "#101a3a", "Gold": "#c9a24d", "Ivory": "#f1e9d6", "Oxblood": "#6e1f2a"}, "background": "Near-black", "text": "Ivory", "button": "Gold", "buttonText": "Near-black", "link": "Gold", "headings": {"font": "Cinzel, serif", "weight": "600", "size": "clamp(2.5rem, 6vw, 5rem)", "lineHeight": "1.1", "letterSpacing": "0.12em", "textTransform": "uppercase"}, "body": {"font": "Cormorant, serif", "size": "1.0625rem", "lineHeight": "1.6"}}
---
Palette: a ground of near-black `#0f0f14`, deep emerald `#0e2f2a`, or navy `#101a3a`; gold `#c9a24d` for rules and headlines; ivory `#f1e9d6` for text; one jewel accent (oxblood `#6e1f2a`) used sparingly.
Type: a tall condensed or geometric display face (Cinzel, Marcellus, Poiret One, or Josefin Sans) for headlines in uppercase with `letter-spacing: 0.12–0.2em`; body in a quiet serif (Cormorant or EB Garamond) or a light geometric sans at 1.0625rem/1.6.
Surface: flat dark ground; gold as flat color or a subtle gradient (`linear-gradient(135deg, #d8b45c, #a8822f)`) on headline text via `background-clip: text` and on rules; every element sits flat on the ground.
Shapes: double hairline frames (a `border` plus an offset `outline`), stepped corners via `clip-path`, a sunburst behind the hero from `repeating-conic-gradient`, chevron dividers; strict horizontal symmetry with centered headlines.
Imagery: photography desaturated and tinted toward the ground (`filter: grayscale(1) sepia(0.3)`) under a dark scrim, or replaced by pattern; framed images carry a 1px gold border.
Motion: the sunburst fades in on load (1200ms); gold rules draw in on scroll; hover brightens gold.
Avoid: rounded corners, light backgrounds, heavy sans body text, bright saturated colors.
