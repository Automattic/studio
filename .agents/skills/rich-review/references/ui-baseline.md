# UI baseline

Apply these rules to changed UI where the project leaves the decision open. Follow project conventions, `AGENTS.md`, and the touched component or design-system `README.md` files for design choices, and assess applicable accessibility criteria separately. Each priority is a starting point. Adjust it to the task impact and cite the rule ID in findings. Check that the changed code can reach the affected state.

When a project README or `AGENTS.md` states a more specific rule, follow that rule and cite it. Keep this baseline for cross-cutting review, accessibility, and mapping checks that do not live in any single README.

## Buttons and actions

- **BTN-1** (P3) Give a group of competing actions at most one high-emphasis action. Use lower emphasis for supporting actions.
- **BTN-2** (P3) Name the action with a specific verb. Add the object when context leaves it ambiguous, as in **Delete** or **Delete site**. For consequential actions, name the outcome directly.
- **BTN-3** (P2) Use the destructive variant for a destructive confirmation. The destructive button can be the primary action visually. Make **Cancel** or another safe action the initial focus and default keyboard action.
- **BTN-4** (P2) Keep submission available when validation can explain what the person needs to fix. Respect genuine prerequisites such as permission or data that is still loading. When a request starts, keep the action label, show progress, and prevent repeat submission.
- **BTN-5** (P3) Use the shared primitive, variants, and sizes where they cover the role. Follow the project's button README for which variant belongs to the action. Keep feature-specific styles focused on placement and layout.
- **BTN-6** (P2) Use a link to navigate and a button to perform an action.
- **BTN-7** (P2) Make the whole visible control clickable. Check the pointer hit area against the 24-by-24 CSS pixel minimum and the criterion's spacing and other exceptions. [WCAG 2.5.8](https://www.w3.org/TR/WCAG22/#target-size-minimum)

## Icon-only controls and tooltips

- **ICN-1** (P2) Give each icon-only control an accessible name. [WCAG 4.1.2](https://www.w3.org/TR/WCAG22/#name-role-value)
- **ICN-2** (P3) Use the same action verb in the accessible name and tooltip. The tooltip can omit the target when the surrounding UI makes it clear, or add a shortcut or useful context.
- **ICN-3** (P2) Include the visible label text in the accessible name when the control has a visible text label. [WCAG 2.5.3](https://www.w3.org/TR/WCAG22/#label-in-name)
- **ICN-4** (P2) Make tooltips available on keyboard focus and hover. Support Escape and keep the tooltip available while the pointer moves onto it. Place information needed to use the control where people who cannot access the tooltip can get it. [WAI-ARIA tooltip pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/) · [WCAG 1.4.13](https://www.w3.org/TR/WCAG22/#content-on-hover-or-focus)
- **ICN-5** (P3) Hide decorative icons from assistive technology, including icons that duplicate the adjacent label.

## Menus and submenus

- **MNU-1** (P2) Prefer the project's menu primitive. Give a menu button `aria-haspopup="menu"` or its equivalent and keep `aria-expanded` in sync with the popup. [WAI-ARIA menu button pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/)
- **MNU-2** (P2) Move focus into the menu on open. Support arrow-key movement and keep Tab from stepping through individual menu items. Follow the relevant menu pattern for Home, End, and typeahead, including its optional behavior. [WAI-ARIA menu and menubar pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/)
- **MNU-3** (P2) Return focus to the trigger when Escape dismisses a menu. Let a person open a submenu from the keyboard and by click. In a vertical menu, support Right Arrow to open a submenu. Left Arrow or Escape closes the submenu and returns focus to its parent item. [WAI-ARIA menu and menubar pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/)
- **MNU-4** (P3) Add an ellipsis to a menu action that needs more input to complete. Use a plain action label for immediate commands and for a confirmation that asks only whether to proceed, unless the project uses a broader dialog convention.
- **MNU-5** (P3) Group related items with separators. Put destructive items last in their own group.
- **MNU-6** (P3) Use a shared definition when entry points expose the same command in the same context. Keep wording, icon, availability, and placement consistent in menus serving the same purpose.
- **MNU-7** (P3) Leave a temporarily unavailable item discoverable when its position helps people find it next time. Hide an item when the action never applies in that context.
- **MNU-8** (P2) Use links or a disclosure for ordinary navigation. Use ARIA menu roles for controls that implement the corresponding menu interaction pattern.

## Dialogs and confirmations

- **DLG-1** (P2) Move focus inside when a modal opens and keep Tab navigation within it. Let Escape follow the same dismissal or discard-confirmation path as the visible close control. Restore focus to the opener or a logical successor when it closes. [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- **DLG-2** (P2) Give each dialog an accessible name, usually its visible title. [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- **DLG-3** (P3) Use the wording of the opening action in the dialog title where it clearly names the task. Omit its command ellipsis and use a direct question for a confirmation when appropriate.
- **DLG-4** (P2) Prefer undo for routine actions with reliable recovery. Use confirmation for irreversible, bulk, or high-cost actions when an accidental activation would matter. A needless confirmation on a routine reversible action is typically P3.
- **DLG-5** (P3) A confirmation should identify what will be affected and what will happen. Name the action on the button, and add the object when the surrounding content leaves it ambiguous, as in **Delete** or **Delete site**.
- **DLG-6** (P2) In a destructive confirmation, set initial focus to **Cancel** or the safe action. [WAI-ARIA modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- **DLG-7** (P3) Place **Cancel** and the primary action in the order established by the project's dialog README or equivalent guidance.
- **DLG-8** (P2) Warn before a close or navigation action would discard meaningful unsaved input.

## Focus and keyboard

- **KBD-1** (P2) Make interactive functionality operable by keyboard. Raise the priority if the change makes the task impossible for keyboard users. [WCAG 2.1.1](https://www.w3.org/TR/WCAG22/#keyboard)
- **KBD-2** (P2) Provide a visible focus indicator on interactive elements. Supply a visible replacement when overriding the default outline. [WCAG 2.4.7](https://www.w3.org/TR/WCAG22/#focus-visible)
- **KBD-3** (P2) Keep author-created overlays, sticky headers, or toolbars from fully covering a focused control. [WCAG 2.4.11](https://www.w3.org/TR/WCAG22/#focus-not-obscured-minimum)
- **KBD-4** (P2) Give dragging an equivalent single-pointer action without dragging, such as click or tap controls, subject to the criterion's exceptions. Check keyboard access separately. [WCAG 2.5.7](https://www.w3.org/TR/WCAG22/#dragging-movements) · [WCAG 2.1.1](https://www.w3.org/TR/WCAG22/#keyboard)
- **KBD-5** (P2) Prefer project primitives for tabs, toolbars, comboboxes, and listboxes. Check custom controls against the applicable keyboard pattern. [WAI-ARIA Authoring Practices patterns](https://www.w3.org/WAI/ARIA/apg/patterns/)
- **KBD-6** (P3) Display shortcuts using the platform's conventions. Keep system and browser shortcuts available.

## Names, contrast, and status

- **A11Y-1** (P2) Give each form control a programmatic label and a visible label or context that identifies the input. Use placeholder text for hints. [WCAG 3.3.2](https://www.w3.org/TR/WCAG22/#labels-or-instructions) · [WCAG 4.1.2](https://www.w3.org/TR/WCAG22/#name-role-value)
- **A11Y-2** (P2) Measure rendered contrast in light and dark when applicable. Check 4.5:1 for ordinary text and 3:1 for large text. Check 3:1 for graphics and visual cues needed to identify active controls or their states, against adjacent colors. Apply the criteria's exceptions. [WCAG 1.4.3](https://www.w3.org/TR/WCAG22/#contrast-minimum) · [WCAG 1.4.11](https://www.w3.org/TR/WCAG22/#non-text-contrast)
- **A11Y-3** (P2) Pair color with another cue such as text, shape, or an icon when it communicates a state or meaning. [WCAG 1.4.1](https://www.w3.org/TR/WCAG22/#use-of-color)
- **A11Y-4** (P2) Make status messages available to assistive technology without moving focus. Use a status role or polite live region for routine updates and appropriate alert semantics for urgent errors. Check for announcements the shared primitive already provides. [WCAG 4.1.3](https://www.w3.org/TR/WCAG22/#status-messages)
- **A11Y-5** (P3) Prefer a native element with the required semantics and behavior where it fits.

## Forms

- **FRM-1** (P2) Preserve paste in ordinary inputs, including password and code fields. For authentication, verify that people have a way to complete the step without unaided recall or transcription, such as paste, autofill, or an accessible alternative. [WCAG 3.3.8](https://www.w3.org/TR/WCAG22/#accessible-authentication-minimum)
- **FRM-2** (P2) Reuse or let people select information they already provided in the same process. Apply the criterion's exceptions for essential, security-sensitive, or stale information. [WCAG 3.3.7](https://www.w3.org/TR/WCAG22/#redundant-entry)
- **FRM-3** (P3) Preserve Enter-to-submit for a single-field form with a submit action. Keep Enter for a newline in multiline fields. Use the platform's modifier with Enter when offering a multiline submit shortcut.
- **FRM-4** (P3) Make validation discoverable. Allow a submission attempt to reveal missing or invalid values where safe, or explain unmet prerequisites before the attempt. Put errors next to their fields and focus the first invalid field or an error summary when that helps recovery.

## States

- **ST-1** (P2) Show progress for work that takes noticeable time. Avoid flashing a loading indicator on fast responses.
- **ST-2** (P2) Show errors near their source. State what happened and how to recover. Preserve the person's input.
- **ST-3** (P3) Give an empty state a useful next step when the person can act on it.
- **ST-4** (P2) On failure, roll back an optimistic update or reconcile it with the authoritative state, and tell the person what happened.
- **ST-5** (P3) Confirm copy, save, or send after success.
- **ST-6** (P2) Handle long names, paths, and numbers without overlap or inaccessible controls. Make the full value available if it is truncated.
- **ST-7** (P3) Match skeleton dimensions to their final content so loading causes minimal layout shift.
- **ST-8** (P3) Keep placeholders free of extra borders, outlines, and shadows. A muted fill is enough to reserve space. Check image placeholders while loading and when an image is missing or fails. Apply any image framing only once the image loads. Preserve focus indicators and borders that identify an interactive control.

## Copy

- **CPY-1** (P3) Use one term for a concept and consistent wording for the same action across surfaces.
- **CPY-2** (P3) Follow project capitalization. Default to sentence case for labels, headings, and messages.
- **CPY-3** (P3) Use the ellipsis character (`…`) for an ellipsis in interface copy.
- **CPY-4** (P3) Use plain language for errors. Give the problem and recovery step. Include any diagnostic code as supporting detail.
- **CPY-5** (P3) Describe a toggle by what happens when it is on.

## Layout, theme, and motion

- **LYT-1** (P3) Match peer spacing, sizing, and alignment. Use existing design tokens where available.
- **LYT-2** (P2) Check that text can resize to 200% without loss of content or function. Check the reflow requirement separately, including the equivalent of 320 CSS pixels for vertically scrolling web content, with the criterion's exceptions for content that requires two-dimensional layout. [WCAG 1.4.4](https://www.w3.org/TR/WCAG22/#resize-text) · [WCAG 1.4.10](https://www.w3.org/TR/WCAG22/#reflow)
- **LYT-3** (P2) Use theme color tokens. Check whether changed hard-coded colors break supported themes.
- **LYT-4** (P3) Respect reduced-motion preferences for non-essential animation. Prefer transform or opacity for simple visual transitions when they give the intended result.

## Internationalization

- **I18N-1** (P2) Use the project's translation functions with the active locale. Evaluate translations at call time when locale data can load after module initialization or change during use. Translate whole messages with placeholders for changing values so translators can reorder them.
- **I18N-2** (P3) Leave room for longer translations. Size controls for their content across locales.
- **I18N-3** (P3) Use logical properties or the project's RTL tooling for directional spacing and icons.
- **I18N-4** (P3) Format dates, numbers, and units with locale-aware APIs.
