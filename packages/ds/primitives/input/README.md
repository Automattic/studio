# Input

Use `Input` for a single-line value the person types or pastes, such as a site name, URL, or folder path. Use `Textarea` when the value can wrap onto more than one line. Use [InputGroup](../input-group/README.md) when an icon, prefix, suffix, or inline action sits inside the same border as the field.

`Input` accepts native input props plus `variant`. Compact height comes from `data-control-size="compact"` on the field or a surrounding group.

## Choose the control

| Need                                                    | Control                                                     |
| ------------------------------------------------------- | ----------------------------------------------------------- |
| One line of text                                        | `Input`                                                     |
| More than one line                                      | `Textarea`                                                  |
| Icons, prefixes, suffixes, or actions inside the border | `InputGroup` with `InputGroupInput` or `InputGroupTextarea` |

## Variants, size, and states

- `variant="default"` is the standard bordered field. It fills the width of its container and uses the shared 32px control height.
- `variant="ghost"` drops the border and fill until hover or focus. Use it for compact inline edits, such as the width and height fields in the responsive preview toolbar.
- `variant="group"` is the borderless field `InputGroupInput` renders. Callers use `InputGroupInput` rather than setting this variant themselves.
- For a compact field, set `data-control-size="compact"` on the field or a surrounding group. Compact sizing applies to standalone inputs. Fields inside an `InputGroup` keep the group’s height.
- Disabled inputs use reduced opacity and ignore pointer events. `readOnly` keeps the value visible and selectable.
- `aria-invalid="true"` turns the border destructive. Keyboard focus keeps that destructive color on the thicker inset ring.
- When the value is clipped, the field fades the clipped edge so the overflow stays visible as a cue. The border and focus ring stay solid.

`Textarea` uses the same labeling and invalid rules. Its default `sizing="content"` grows with the text. Use `sizing="fixed"` when the field should keep a set height.

## Labeling

- Pair every input with a visible `FieldLabel`. Point `htmlFor` at the input’s `id` so clicking the label focuses the field.
- Use `aria-label` only when a visible label is genuinely absent, such as a search field whose surrounding chrome already names the task, or a one-field dialog whose title already identifies the input. See the [dialog guidelines](../dialog/README.md).
- Keep `placeholder` for a short example of the expected value, such as `https://example.com`. Put the field name in the label and any required instruction in `FieldDescription` or `FieldError`.
- Group related fields in a `FieldGroup`. Put help under the control it describes.

```tsx
<Field>
	<FieldLabel htmlFor={ urlId }>Import from a website URL</FieldLabel>
	<Input
		id={ urlId }
		type="url"
		placeholder="https://example.com"
		value={ value }
		aria-invalid={ error ? true : undefined }
		aria-describedby={ error ? `${ descriptionId } ${ errorId }` : descriptionId }
		onChange={ ( event ) => setValue( event.target.value ) }
	/>
	<FieldDescription id={ descriptionId }>
		Enter a website URL that starts with http:// or https://.
	</FieldDescription>
	{ error ? <FieldError id={ errorId }>{ error }</FieldError> : null }
</Field>
```

## Invalid state

- Set `aria-invalid` when the value fails validation. Leave it unset while the field is valid.
- Put `FieldError` directly below the input inside the same `Field`. Give the error an `id` and point the input’s `aria-describedby` at that `id`. Include the `FieldDescription` id in `aria-describedby` when help text is also present.
- `FieldDescription` can show the error in place of help text with its `error` prop. Point `aria-describedby` at that description’s `id` in that case.
- Keep the person’s input after a failed save. Focus the first invalid field when that helps recovery.
