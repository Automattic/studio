---
title: "Bauhaus"
description: "Primary colors, elementary shapes, and functional type: the page is composed of circles, triangles, and bars in red, yellow, and blue on white and black, with a geometric sans and an asymmetric grid. The shapes are the ornament and each one does a job — a red disc behind a number, a yellow bar under a headline, a blue triangle pointing at the call to action."
theme: {"palette": {"White": "#ffffff", "Black": "#141414", "Red": "#d7261e", "Yellow": "#f2c318", "Blue": "#1d4e9e"}, "background": "White", "text": "Black", "button": "Red", "buttonText": "White", "link": "Blue", "headings": {"font": "Jost, sans-serif", "weight": "700", "size": "clamp(2.5rem, 8vw, 7rem)", "lineHeight": "1", "letterSpacing": "-0.01em", "textTransform": "lowercase"}, "body": {"font": "Jost, sans-serif", "size": "1rem", "lineHeight": "1.5"}}
---
Palette: white `#ffffff`, black `#141414`, red `#d7261e`, yellow `#f2c318`, blue `#1d4e9e`; flat fields at full strength, one primary dominant per section.
Type: one geometric sans (Jost, Outfit, or Josefin Sans — Futura-class) for everything; headlines at `clamp(2.5rem, 8vw, 7rem)`, weight 700, often lowercase; body 1rem/1.5; large numerals used as graphic elements.
Surface: flat, solid fills with crisp edges; sections alternate white and black backgrounds.
Shapes: circles (`border-radius: 50%`), triangles (`clip-path: polygon(...)`), and rectangles as absolutely positioned elements behind or beside content; 4–8px rules in one primary; content offset from center.
Imagery: photos in black-and-white or with one primary overlaid (`mix-blend-mode: multiply`), cropped into a circle or rectangle that belongs to the shape system.
Motion: shapes rotate or slide in once on first view (400ms); hover swaps a shape's color between two primaries.
Avoid: pastel tints, rounded containers, serifs, any color beyond the three primaries plus black and white.
