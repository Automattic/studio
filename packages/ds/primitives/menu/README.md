# Menus and dropdowns

Use the shared primitives from `@studio/ds` so dropdowns inherit keyboard behavior, placement, row spacing, and theme styles.

## Choose the control

| User intent                                                     | Primitive                               |
| --------------------------------------------------------------- | --------------------------------------- |
| Run an action, such as Rename or Copy link                      | `Menu.Item`                             |
| Change an option inside an action menu, such as sort order      | `Menu.RadioGroup` with `Menu.RadioItem` |
| Toggle an independent option inside a menu                      | `Menu.CheckboxItem`                     |
| Pick a field value, such as Language                            | `Select`                                |
| Find choices in a long, searchable list                         | `Combobox`                              |
| Interact with form fields or other controls in a floating panel | `Popover`                               |

## Build the menu

```tsx
<Menu.Root>
	<Menu.Trigger render={ <Button variant="ghost">{ __( 'Site actions' ) }</Button> } />
	<Menu.Popup>
		<Menu.Item onClick={ rename }>{ __( 'Rename' ) }</Menu.Item>
		<Menu.Separator />
		<Menu.Item destructive onClick={ confirmDelete }>
			{ __( 'Delete site' ) }
		</Menu.Item>
	</Menu.Popup>
</Menu.Root>
```

- Give icon-only triggers a label that identifies their purpose, such as “Site actions.” Show the current value and a chevron on a labeled choice trigger. `Select` supplies its own chevron.
- Use the default below-trigger, start-aligned placement. Set `align="end"` when the trigger sits against a trailing edge. Use `side="top"` for bottom-anchored controls such as the composer model picker and account menu. Leave collision handling enabled so the popup can flip when space runs out.
- Use `Menu.ContextMenuRoot`, `Menu.ContextMenuTrigger`, and `Menu.ContextPopup` for context menus. Give users a visible route to those actions too. Use `Menu.SubmenuTrigger` and `Menu.SubmenuPopup` for a related set of actions that needs a submenu.
- Reuse the action's established icon. Keep labels in one column and reserve the trailing edge for status text, checks, submenu chevrons, and keyboard shortcuts. Mark a custom leading icon wrapper with `data-icon="inline-start"` so the primitive can align rows. Use `Menu.Shortcut` to show a shortcut that already works.
- Apply the [shared control feedback rules](../README.md#control-feedback). Let leading icons inherit the row label’s color. For a trailing status with an icon, put `data-icon="inline-end"` on their shared wrapper so both use the muted foreground. Shortcuts and submenu chevrons stay muted when the row highlights or its submenu opens. The shared checkmark for a selected or checked item uses foreground.
- Keep the shared row height, zero gap between rows, insets, radii, and highlighted states. Use `Menu.Separator` between meaningful groups and `destructive` for actions that destroy data. Fix recurring presentation issues in the primitive so each menu inherits the improvement.
- Let actions dismiss the menu. Keep it open when the interaction needs inline feedback or repeated changes, as described in the [copy action guidelines](../../../../apps/ui/src/features/clipboard/README.md). When an action opens a dialog, let the dialog take focus.

## Secondary row actions

Treat Pin and Unpin as a second action in the row. Make it a sibling menu item with its own hit area and accessible name, such as “Pin Balanced.” Use `Menu.CheckboxItem` for the toggle and keep the menu open so people can pin several items.

Let the pin icon inherit the pin control's foreground so it responds to hover and keyboard focus on that target. Hovering the label can reveal the pin, and the pin must also be reachable by keyboard and touch.

Check the trigger and menu in light and dark. Open with the keyboard, move through the items with the arrow keys, and verify Escape closes the popup and returns focus to its trigger. At a window edge, check that the popup and its items remain reachable.
