# WordPress Studio review standards

Follow the root `AGENTS.md` and more specific guidance for the changed path. Component, dialog, field, alert, menu, theme, settings, notification, clipboard, composer, and keyboard rules live in those `README.md` files. Read them fresh on each review. Use this reference for mapping and for WordPress Studio rules that do not live in a README.

## Sources to read for the touched surface

- Primitives, button hierarchy, control size, feedback, and restyling: `packages/ds/primitives/README.md`
- Dialogs: `packages/ds/primitives/dialog/README.md`
- Fields: `packages/ds/primitives/field/README.md`
- Alerts and notices: `packages/ds/primitives/alert/README.md`
- Menus: `packages/ds/primitives/menu/README.md`
- Theme tokens, motion, and contrast: `packages/ds/theme/README.md`
- Keyboard helpers: `apps/ui/src/lib/keyboard/README.md`
- Settings: `apps/ui/src/features/settings/README.md`
- Notifications: `apps/ui/src/features/notifications/README.md`
- Copy actions: `apps/ui/src/features/clipboard/README.md`
- Composer commands: `apps/ui/src/features/composer/README.md`
- App structure and connectors: `apps/ui/README.md`

Also read a `README.md` in the touched folder or its parents when one exists. Cite the README section for a component finding. Use this file when the rule is about WordPress Studio layout, shared site actions, or review mapping.

## Workspace

- **Top-right actions.** Keep the panel visibility control at the far right. Place **Expand panel** or **Show chat** immediately to its left when shown. **Start site** and **Stop site** alternate in the same position. Keep **Publish** as the sole button with a visible label. Place new actions to the left of **Publish** by default. Keep **Publish** visible at narrow widths. **Start site** and **Stop site** may leave the header when space is tight. See `apps/ui/src/features/sites/site-header-actions/` and `apps/ui/src/features/sites/panel-layout-controls/`.
- **Sidebar section headers.** In a site section with an add action, put the plus at the far right and open the new WordPress site dialog from it. Use equal-sized buttons with no gap between them. Keep the far-right primary action visible. Reveal the secondary actions on hover and keep them reachable by keyboard. Keep the filter control visible while a filter is active so people can clear it. See `apps/ui/src/features/sidebar/site-list/` and `packages/ds/primitives/README.md`.
- **Site menu.** Use one shared source of actions and menu items for the workspace header, the sidebar ellipsis, and the right-click context menu for a single site. For the same target site and state, keep the actions, labels, icons, submenus, grouping, order, availability, and behavior identical, including **Section**. See `apps/ui/src/features/sites/site-menu/` and the sidebar's `site-status-button.tsx` and `site-row-menu.tsx`.
- **Site menu order.** Place a new action based on what selecting it does. Reserve the first group for workspace actions such as showing or hiding chat. Follow it with site operation and access, keeping **Open in** and direct destinations together. Keep site organization actions such as **Rename**, **Pin**, and **Section** together. Near the bottom, group actions that save, share, or send out the site's state, including **Checkpoints**, **Share**, **Publish**, and **Export**. Put the delete action last, separated from the other actions. **Delete** and **Delete site** are both acceptable; the noun after **Delete** may name the target. Use separators where the purpose changes.
- **When to use a submenu.** Give a feature with several related actions one top-level entry. Put the actions under a named submenu in the appropriate group. When the feature creates items people can revisit, offer both creation and access to existing items together. For example, put creating and viewing previews together, and give **Checkpoints** a submenu with actions to save a checkpoint and open the checkpoint list. A single standalone action can stay at the top level.
- **Overflow buttons.** Place the ellipsis at an outer edge of an icon button group. Use the edge that fits the surrounding layout.
- **Submenu icons.** Give submenu actions leading icons by default. Keep text-only menus consistent across all rows, as in the tab context menu. See `packages/ds/primitives/menu/README.md`.

## Controls and visible labels

- Compare the affected control with immediate peers serving the same role. Check the shared primitive, variant, size, type, shape, icon placement, and interaction states. Check for the same behavior in light and dark. Start with `packages/ds/primitives/README.md` and its control feedback section.
- Feature-level overrides to a shared control's visual styling are exceptions. Use the shared size, variant, and tokens for the role. Flag ad hoc styling that changes the primitive's type, padding, shape, or feedback without a concrete surface requirement. A feature still owns layout around the control. For example, provider and environment badges in the Connect site picker use the shared `Badge`. A new badge font or padding override with the same role as its peers is a P3 finding. A change to the shared primitive itself should be reviewed across callers.
- Keep visible settings legends and meaningful field labels. A one-field dialog can use the title as its visible context when it clearly identifies the input. The field still needs a translated accessible name. See `apps/ui/src/features/settings/README.md` and `packages/ds/primitives/dialog/README.md`.
- For button emphasis, destructive treatment, toolbar controls, and icon-only labels, follow `packages/ds/primitives/README.md` and `packages/ds/primitives/dialog/README.md`. Report a newly introduced label mismatch as P3. Assess missing or misleading accessible names by their impact.
- **Leading icons in labeled buttons.** For a `Button` or `ToolbarButton` with an icon before a visible label, check that the icon or its wrapper is a direct child with `data-icon="inline-start"`. This gives the icon the shared 8px inset. Trace conditional icons and custom components through to the rendered button, including cases the linter cannot see. Report a missing or misplaced attribute as P3. Exclude icon-only buttons and trailing icons. See `packages/ds/primitives/control.module.css`.

## Copy and task flows

- Use **WordPress Studio** in user-facing copy, **composer** for the message entry area, and **chat** for the conversation. Preserve literal identifiers. Use the same wording for the same action across surfaces, checking the target and outcome as well as the string. For example, the WordPress.com provider uses **Log in** in `packages/providers/wpcom/descriptor.ts` and Settings. Other providers may use their own wording. Flag a verified mismatch for the same action as P3 unless the wording actually misdirects people.
- Look for unnecessary steps when a button names a definite action and the next screen repeats the same choice. For example, compare a WordPress.com account action with the established account flow before proposing a new chooser. Confirm that the next step genuinely duplicates a decision. A chooser for multiple available methods can serve a distinct purpose.
- Verify that a copy action confirms only after success and uses the shared clipboard feedback for that surface. Consult `apps/ui/src/features/clipboard/README.md`.

## Errors, alerts, and notifications

Read the [field guidelines](../../../../packages/ds/primitives/field/README.md), [alert guidelines](../../../../packages/ds/primitives/alert/README.md), and [notification guidelines](../../../../apps/ui/src/features/notifications/README.md). Check changed copy against the README for its surface. Flag multi-sentence field errors, redundant **Try again** instructions beside a submit button, and raw `error.message` strings shown to users. For notifications, trace the caller through `apps/ui/src/data/app-messages.ts` and the rendered surface. Include operation changes that affect when a notice fires, even if the card itself is untouched.

Check what the person already sees where they took the action. Keep feedback in that surface when it can communicate the outcome clearly, and flag global toasts that repeat it. Keep routine background checks quiet. Use a toast for an outcome or recovery step the person could otherwise miss. Review the notice with its details collapsed: the visible notice needs to identify what failed and keep any required recovery control reachable without expansion.

Match the lifetime to the outcome. Routine confirmations expire after they become visible. Progress stays until it resolves or the person dismisses it. Important errors and warnings stay until dismissal or recovery. Trace one operation through progress, success, failure, and retry, and reuse its notification ID so updates replace it in place.

Trigger the actual operation and inspect its copy, placement, timing, and dismissal in light and dark. Exercise failure and recovery and, when the stack changes, check queue promotion and overflow. Check keyboard access to details, actions, and dismissal, focus when a card leaves, and screen reader announcements without moving focus.

## Settings, composer, command palette, and dialogs

- For a settings change, read `apps/ui/src/features/settings/README.md`. When a row is renamed, check the Settings search catalog and that the setting ID is preserved. For switches with a command palette action, check both directions against the Settings label.
- For a composer change, read `apps/ui/src/features/composer/README.md`. Check that the same action keeps the same wording and icon on buttons, menus, and Settings.
- Command palette actions that have no dedicated README still use short, sentence-case labels that follow the wording on buttons. Add an ellipsis (`…`) when the command needs more input before it completes. Omit it when the command runs immediately, opens a view, or only asks for confirmation. Use the Settings switch label as the source for a palette toggle, and keep the established icon for an action or feature across the command palette, menus, and Settings.
- For a dialog change, read `packages/ds/primitives/dialog/README.md`. Confirm titles, descriptions, actions, dismissal, and focus against that file rather than a remembered dialog rule.

## Runtime and verification

- For changed renderer capabilities, trace the actual Desktop and browser connectors and check the supported Cloud server range where it applies. Look for visible controls with unsupported operations, one-sided implementation, and host state that can go stale. For site operations, check whether the change keeps the CLI as their owner. Check that code reads and writes app configuration through the shared config store. Follow the root `AGENTS.md` for these boundaries and the associated migration rules.
- Check that changed strings translate at call time where the project requires it. Use relevant tests and rendered evidence to substantiate findings. Review visible changes in light and dark when available. For a PR, look for before and after evidence in both schemes per `AGENTS.md`. For agent prompt, tool, or skill changes inside WordPress Studio, check the affected evals using `scripts/eval/README.md`.
