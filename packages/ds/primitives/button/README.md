# Buttons

Use `Button` for an action with a visible label. Use `IconButton` when the control is icon-only.

`Button` defaults to `outline`. `IconButton`, `ToolbarButton`, and `SidebarIconButton` default to a quiet ghost treatment.

## Button

- Choose a variant from the [button hierarchy](../README.md#button-hierarchy). The default control is 32px tall. Use `size="xl"` for a prominent 44px action or `variant="inline-link" size="inline"` for a link inside copy.
- `loading` prevents repeat submissions and puts a spinner before the label. `loadingMode="replace"` hides the visible label while preserving the button width. Pass `loadingAnnouncement` when the spinner needs its own accessible name.
- `disabled` prevents activation. Use `disabledAppearance` to keep a disabled icon or outline visible.
- A native button defaults to `type="button"`. Set `type="submit"` for the form’s submit action.

## IconButton

- Give every icon-only control a translated `label`. It supplies the accessible name and the default tooltip. Put the full action in `label`, including any context needed to distinguish repeated controls, such as the site name in “Actions for %s”. Avoid separate `aria-label` and `aria-labelledby` props.
- Keep the same action verb in the tooltip. When the target is clear from the surrounding UI, use `tooltipLabel` to omit repeated context. For example, show “Dismiss” on a notice and keep the notice title in the accessible name.
- Use `shortcut` to show a keyboard shortcut. Use `tooltipLabel` for feedback such as “Copied” while the accessible name stays “Copy invite link”.
- Keep a toggle’s name stable and use `aria-pressed` to communicate its state. The tooltip can explain the next action. For example, the pressed Annotate button shows “Stop annotating”.
- Use `tooltip={ false }` when a parent supplies the tooltip or the action is already visible. The button still needs its own `label`.
- Use `size="sm"` or `size="compact"` for smaller controls.
