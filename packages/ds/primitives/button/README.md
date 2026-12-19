# Buttons

Use `Button` for an action with a visible label. Use `IconButton` when the control is icon-only.

Follow the [button hierarchy](../README.md#button-hierarchy) for variant choice. `Button` defaults to `outline`. `IconButton`, `ToolbarButton`, and `SidebarIconButton` default to a quiet ghost treatment.

## Button

- Variants: `neutral`, `accent`, `outline`, `segmented`, `muted`, `ghost`, `accent-ghost`, `muted-ghost`, `destructive`, `inline-link`, `inline-text`, `inline-accent`, and `unstyled`.
- Sizes: the default 32px control, `xl` for prominent 44px actions, and `inline` for a link inside copy (`variant="inline-link"`).
- `loading` disables the button and leads the label with a spinner. `loadingMode="replace"` keeps the button width and hides the label. Pass `loadingAnnouncement` when the spinner needs its own accessible name.
- `disabled` prevents activation. Use `disabledAppearance` when the disabled look should stay as an icon or outline rather than fading.
- Base UI renders a native `<button>` with `type="button"` by default, so a button inside a form does not submit it. Set `type="submit"` only for the form’s submit action.

## IconButton

- `label` is both the accessible name and the tooltip text. Every icon-only control needs that name (ICN-1).
- Keep the tooltip wording the same as the accessible name (ICN-2). Only use `tooltipLabel` for transient state feedback, such as `"Copied"` after a copy. Never use `tooltipLabel` to show different default wording than `label`.
- The tooltip can also include a `shortcut`.
- Sizes: default, `sm`, and `compact` for inset actions.
- Set `tooltip={ false }` only when another visible name or a parent tooltip already names the control.
