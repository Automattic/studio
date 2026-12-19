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

Keep it short. Keep `FieldError` to one short line: at most two short sentences, never three. Say what happened in plain language plus a concrete next step when one exists. Never write a multi-sentence paragraph.

- Validation errors state how to fix the input, such as **Enter a site name** or **A section with this name already exists.**
- If a save fails and the cause is known inside a titled dialog or form, state the cause and the fix without repeating the dialog title: **Disk is full. Free up space and try again.** If the cause is unknown, name what failed and the next step: **Couldn’t rename the preview. Try again.**
- Use **Couldn’t [verb] [thing]** with a curly apostrophe. Don’t use `Could not`, `Failed to`, `Unable to`, `Action failed`, or `An error occurred`.
- Map known causes such as a full disk, a permission error, or being offline to plain copy with a recovery step. Don’t show raw `error.message`. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`.
- Use sentence case. A single phrase or title has no trailing period. Two short sentences do.

A problem that belongs to the form as a whole uses an [alert](../alert/README.md). A toast is never the sole feedback while the form or dialog is open. See the [notification guidelines](../../../../apps/ui/src/features/notifications/README.md).
