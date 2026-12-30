---
title: "Document split"
description: "The first screen is half photograph, edge to edge, and half document: a ruled page with a heading, a short text, a boxed list of particulars, and its actions at the foot. The pictures stay loose and full-bleed, and everything written looks like a page from the same well-set document."
compositions: "The composed sections are pages of the document, with its rules and margins."
---
Build: the hero is an `alignfull` two-column group with the grid layout in its markup, `gap: 0`, one viewport high; the left half is one cover block with no padding, and the right half centers a column of 420–520px. The document has fixed parts, used across the site: a rule across its top, a heading, a body, a bordered box with short lines of real details such as hours, sizes, or what is included, and a foot with the main action and one link. Further down, the halves change sides and proportions, and a long section may run several document parts beside one tall picture that is `position: sticky`. Forms, prices, and policies use the boxed list. Pictures always touch at least one edge of the screen. Inner pages open directly with the document, its title in the heading, and a narrower picture.
Fallback: on mobile the picture comes first at 60dvh, and the document follows at full width with its rules and box.
