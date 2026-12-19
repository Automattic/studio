# Alerts and notices

Use `Alert` for a message that belongs to a form, dialog, or panel as a whole. A leading `svg` child becomes its icon.

```tsx
<Alert variant="destructive">
	<AlertTitle>{ __( 'Couldn’t create site' ) }</AlertTitle>
	<AlertDescription>{ __( 'WordPress Studio can’t write to this folder.' ) }</AlertDescription>
	<AlertActions>
		<Button type="button" onClick={ chooseFolder }>{ __( 'Choose folder' ) }</Button>
	</AlertActions>
</Alert>
```

- `AlertTitle` names what happened. `AlertDescription` adds the cause and recovery step when the title isn’t enough. `AlertActions` holds the recovery control.
- Use `variant="destructive"` for a failure, `warning` for a recoverable risk, `info` for context, and `success` for a completed result that stays on the surface.

## Choosing a surface

- Use `FieldError` next to the control for a problem with one input. See the [field guidelines](../field/README.md).
- Use an inline `Alert` for a problem with the form, dialog, or panel as a whole. Clear it when the problem is resolved. A toast is never the sole feedback while the form or dialog is open.
- Use a [notification](../../../../apps/ui/src/features/notifications/README.md) after the person leaves or for a background operation.

## Error copy

Keep the title and description short. A single phrase or title has no trailing period.

- Start with a short title, such as **Couldn’t create site**.
- Add at most one brief sentence, and only when the title still needs a cause or next step, such as **WordPress Studio can’t write to this folder.**
- Offer at most one action, such as **Choose folder**. Drop **Try again** when a Save or retry button is already visible right below.
- When the cause is unknown, use **Couldn’t [verb] [thing]** with a curly apostrophe. Don’t use `Could not`, `Failed to`, `Unable to`, `Action failed`, or `An error occurred`.
- Map known causes to plain copy. Don’t show raw `error.message` as the title or body. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`.
- Use sentence case.
