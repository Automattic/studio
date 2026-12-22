---
title: "Tilted reel"
description: "Images run across sections in full-width strips rotated a few degrees, like a film reel laid diagonally across the page, at two or three points down the page. The reel is the page's spine; the sections between the strips stand straight, each arranged for what it holds."
compositions: "The composed sections stand straight, between the strips."
---
Build: each strip a flex row of image blocks with a fixed height and a small gap, wider than the viewport (`width: 120vw; margin-inline-start: -10vw`), `transform: rotate(-4deg)`, inside a section with `overflow: hidden` and enough block padding that the rotation never clips; a strip sits between two sections or along the edge of one, and covers empty space only, clearing the nearest line of text by at least one line-height; the sections between strips are straight `alignwide` groups, with images of their own where the content needs them; strips alternate rotation direction down the page.
Fallback: strips lose the rotation and become horizontal scroll-snap rows on mobile.
