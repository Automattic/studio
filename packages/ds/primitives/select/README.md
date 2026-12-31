# Select

Use `Select` when someone picks one value for a field, such as Language or PHP version. The trigger shows the current value and a chevron. The list is for choosing that value.

`Select` is Base UI’s root. Pass `value` or `defaultValue`, `onValueChange`, `items`, and `disabled` there. Nest `SelectTrigger`, `SelectValue`, `SelectContent`, and `SelectItem` inside it.

## Choose the control

| User intent                                              | Primitive                                    |
| -------------------------------------------------------- | -------------------------------------------- |
| Pick a field value from a short list                     | `Select`                                     |
| Run an action, or change an option inside an action menu | [Menu](../menu/README.md)                    |
| Find or check items in a long, searchable list           | `Combobox`                                   |
| Switch sections or a small set of always-visible scopes  | `Tabs`, including `TabsList variant="scope"` |

## Build the select

```tsx
<Select items={ options } value={ value } onValueChange={ setValue }>
	<SelectTrigger id={ languageId } fullWidth>
		<SelectValue />
	</SelectTrigger>
	<SelectContent>
		{ options.map( ( option ) => (
			<SelectItem key={ option.value } value={ option.value }>
				{ option.label }
			</SelectItem>
		) ) }
	</SelectContent>
</Select>
```

- `SelectTrigger` uses button variants `outline` (default), `ghost`, `muted`, `muted-ghost`, `neutral`, `accent`, and `accent-ghost`. Set `fullWidth` when the trigger should fill a form row. The trigger supplies its own chevron.
- `SelectValue` shows the selected item’s label. Pass `placeholder` when the field can start empty.
- `SelectContent` portals the list. Defaults are `side="bottom"`, `sideOffset={ 4 }`, `align="center"`, and `alignItemWithTrigger` on. Set `align="end"` when the trigger sits against a trailing edge. Set `alignItemWithTrigger={ false }` when rows include descriptions, so the popup stays aligned to the trigger.
- `SelectItem` takes optional `icon` and `description`. If any row has a leading icon, reserve that space in every row. The selected row shows a check.
- Use `SelectGroup` and `SelectLabel` to name a set of related options.

Pass `items` on `Select` when `SelectValue` needs those labels, including for a value that is no longer offered.

## Labeling

Follow the [field guidelines](../field/README.md) for labels, descriptions, `aria-invalid`, and error copy.

- Pair the select with a visible `FieldLabel`. Point `htmlFor` at the `SelectTrigger` `id`.
- Settings rows that show the name beside the control use `FieldTitle` and give `SelectTrigger` an `aria-label` that matches that visible name.
- Use `aria-label` on `SelectTrigger` only when a visible label is genuinely absent.
- Keep `placeholder` as a prompt for an empty value, such as “Choose a topic.” Put the field name in the label.

## Invalid state

- Set `aria-invalid` on `SelectTrigger` while the error is showing.
- Put `FieldError` directly below the select inside the same `Field`, or replace `FieldDescription` help with its `error` prop. Show the error only once, and point the trigger’s `aria-describedby` at the element that holds it.
- Keep the current selection after a failed save. Clear the error when the person chooses a valid value.

## Placeholder and empty options

- Leave the value unset and set `SelectValue`’s `placeholder` when the person still needs to choose. The trigger uses muted text while the placeholder is showing.
- A placeholder cannot be chosen again from the list. When the value must be clearable, add a `SelectItem` with `value={ null }` and a visible label, such as “None.”
- Give every item a visible label. Keep an empty list from opening onto a blank popup: disable the trigger, or keep at least one explanatory item.

## Keyboard

Open the trigger with Enter, Space, or the arrow keys. Move through items with the arrow keys, Home, and End. Type letters to jump to a matching label. Enter or Space selects the highlighted item. Escape closes the list and returns focus to the trigger. Check the trigger and list in light and dark, including at a window edge.
