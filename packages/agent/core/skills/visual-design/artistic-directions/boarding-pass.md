---
title: "Boarding pass"
description: "Travel paperwork as design: big route codes, tidy fields with small captions, perforated edges, stamps, and punched holes. Practical, with a hint of adventure. For travel, events, couriers, cinemas, hostels, and coffee roasters."
ground: "light"
---
Palette: white ticket stock on a pale tinted ground, a dark carrier color (navy, forest, maroon, or petrol) for type and one full section, and one signal color for the strip and the button. Choose the pair as an airline or railway would: two colors that recognize each other from across a hall.
Type: a semi-condensed sans (Saira Semi Condensed at 700 or Barlow Semi Condensed at 700) for headlines and codes at `clamp(2.25rem, 6.5vw, 5.5rem)` with `line-height: 1`; body in Barlow at 1rem/1.55; data in B612 Mono.
Surface: flat stock on the ground with a crisp edge and one very light shadow; a security pattern of fine lines on one panel.
Shapes: perforations from a dashed line with two punched half-circles (`radial-gradient` masks), a colored strip along the top of a panel, small stamps; a 12–16px radius on ticket corners only.
Imagery: clear documentary color photography (`filter: contrast(1.05)`), used like the picture side of a postcard.
Motion: a panel tears away by 6px along the perforation on hover; numbers flip once like a departure board.
Avoid: fake barcodes and invented codes that look like real data, plane and globe icons, tiny captions below 12px, every section as a ticket.
