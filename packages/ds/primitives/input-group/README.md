# Input group

Use `InputGroup` when a field needs a leading or trailing icon, a prefix or suffix, or an inline action such as Copy, Clear, or Show password inside the same border. Use a plain [Input](../input/README.md) when the field stands alone.

The group draws one border around the field and its addons. Clicking an addon that is not a button focuses the input or textarea.

## Parts

| Part                 | Role                                                                                         |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `InputGroup`         | Bordered row. `variant` is `default`, `composer`, or `commands`.                             |
| `InputGroupInput`    | The single-line field. Same props as `Input`, without `variant`.                             |
| `InputGroupTextarea` | The multiline field. Same props as `Textarea`, without `variant`. The group grows to fit it. |
| `InputGroupAddon`    | Leading or trailing slot. `align` is `inline-start` (default) or `inline-end`.               |

`InputGroup` and `InputGroupAddon` accept native `div` props. Give the group an accessible name when the addons need to be announced as part of the same control.

`composer` is the message composer shell. `commands` matches the command palette inset. Most form fields use the default variant.

## Addons and actions

- Put a decorative icon or a short prefix such as `https://` in `InputGroupAddon`. Hide decorative icons from assistive technology.
- Put each independent action in its own `IconButton` with a `label`. The addon sizes those buttons automatically. Place Copy and Show password together in a trailing addon, with 2px between their click targets. See the [control feedback rules](../README.md#control-feedback).
- Keep addon text and icons concise so the field retains usable width. Truncate a long prefix, such as a parent folder path, rather than crowding the editable value.
- After Clear, return focus to the field so typing can continue.

```tsx
<InputGroup>
	<InputGroupInput
		aria-label="Search settings"
		placeholder="Search"
		value={ query }
		onChange={ ( event ) => setQuery( event.target.value ) }
	/>
	<InputGroupAddon>
		<SearchIcon aria-hidden="true" />
	</InputGroupAddon>
	{ query ? (
		<InputGroupAddon align="inline-end">
			<IconButton
				size="compact"
				icon={ <XIcon /> }
				label="Clear search"
				onClick={ () => setQuery( '' ) }
			/>
		</InputGroupAddon>
	) : null }
</InputGroup>
```

A search field can use `aria-label` when it has no visible `FieldLabel`. Other grouped fields still use a visible `FieldLabel` whose `htmlFor` points at `InputGroupInput` or `InputGroupTextarea`. Follow the [input labeling rules](../input/README.md#labeling) and the [field guidelines](../field/README.md).

## Focus and invalid state

- Keyboard focus on the field draws one ring around the whole group. Buttons inside the group show their own focus ring.
- Set `aria-invalid` on `InputGroupInput` or `InputGroupTextarea`. The group border and the focused ring both use the destructive color.
- Wire `aria-describedby` to `FieldDescription` or `FieldError` the same way as a plain input. Put the error below the group, inside the same `Field`, and show it only once.
