# Fields

Use `Field` with `FieldLabel`, `FieldDescription`, and `FieldError` for a form row. Group rows in a `FieldGroup`. Text uses `Input` and `Textarea`, or `InputGroup` for buttons and icons inside the border.

```tsx
<Field>
	<FieldLabel htmlFor={ inputId }>{ __( 'Site name' ) }</FieldLabel>
	<Input
		id={ inputId }
		aria-invalid={ error ? true : undefined }
		aria-describedby={ error ? errorId : undefined }
		value={ name }
		onChange={ ( event ) => {
			setName( event.target.value );
			setError( '' );
		} }
	/>
	{ error ? <FieldError id={ errorId }>{ error }</FieldError> : null }
</Field>
```

- Connect `FieldLabel` with `htmlFor` and the control `id`. When a one-field dialog title already names the input, omit the visible label and give the control a translated `aria-label`. See the [dialog guidelines](../dialog/README.md).
- Put help in `FieldDescription` with the control it explains. Pass `error` to replace that help with the field error without shifting the layout.
- Put `FieldError` directly below the control in the same `Field`. Give it an `id` and point the control’s `aria-describedby` at that `id`. Set `aria-invalid` on the control while the error is showing. `FieldError` already uses `role="alert"`.
- Preserve the person’s input after a failed save. Clear the error when they edit the field.

## Error copy

Keep `FieldError` to one short phrase on a single line, typically 3–6 words. A single phrase has no trailing period. Drop **Try again** when the form’s Save or submit button is already right below the error.

- Validation: **Enter a site name**, **Section name already exists**
- Known cause: **Not enough disk space**, **No folder access**, **No internet connection**
- Unknown cause: **Couldn’t rename site**, **Couldn’t rename section**, **Couldn’t rename preview**
- Use **Couldn’t [verb] [thing]** with a curly apostrophe. Don’t use `Could not`, `Failed to`, `Unable to`, `Action failed`, or `An error occurred`.
- Map known causes to plain copy. Don’t show raw `error.message`. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`.
- Use sentence case.

A problem that belongs to the form as a whole uses an [alert](../alert/README.md). A toast is never the sole feedback while the form or dialog is open. See the [notification guidelines](../../../../apps/ui/src/features/notifications/README.md).
