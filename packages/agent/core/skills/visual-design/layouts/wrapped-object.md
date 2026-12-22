---
title: "Wrapped object"
description: "A single object, cut out from its background, floats large in the text, and the words follow its outline instead of sitting in a box. A ruled row of three facts closes the first screen. Further down, other objects interrupt the text in the same way, from the other side."
compositions: "The composed sections stand between the wrapped objects."
---
Build: generate the object as a cutout on a transparent background, whole and uncropped, with a simple outline: a plate, a bag, a tool, a plant. The image block floats inside the group that holds the headline and the text (`float: right; width: min(45%, 520px)`), with `shape-outside` following it (a `circle()` or `ellipse()` for a round object, a `polygon()` for the others) and a `shape-margin` of 1.25rem; give the text enough lines to bend around it. The buttons clear the float. The fact row is three columns under one hairline rule, with facts the site really has. One or two later sections float another object on the left. Everything else on the page keeps its photographs in plain rectangles, so the objects stay the event.
Fallback: on mobile the object stops floating and sits centered between the headline and the text.
