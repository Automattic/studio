# Alerts and notices

Use `Alert` for a message that belongs to a form, dialog, or panel as a whole. A leading `svg` child becomes its icon.

```tsx
<Alert variant="destructive">
	<AlertTitle>{ __( 'Couldn’t create site' ) }</AlertTitle>
	<AlertDescription>{ __( 'Folder isn’t writable. Choose another location.' ) }</AlertDescription>
	<AlertActions>
		<Button>{ __( 'Choose folder' ) }</Button>
	</AlertActions>
</Alert>
```

- `AlertTitle` names what happened. `AlertDescription` adds the cause and recovery step when the title isn’t enough. `AlertActions` holds the recovery control.
- Use `variant="destructive"` for a failure, `warning` for a recoverable risk, `info` for context, and `success` for a completed result that stays on the surface.

## Choosing a surface

- One input: `FieldError` next to that control. See the [field guidelines](../field/README.md).
- The form, dialog, or panel as a whole: an inline `Alert`. Keep it visible while that surface is open. A toast is never the sole feedback while the form or dialog is open.
- After the person leaves, or for a background operation: a [notification](../../../../apps/ui/src/features/notifications/README.md).

## Error copy

Keep the title and description short. A single phrase or title has no trailing period.

- Start with a short title, such as **Couldn’t create site**.
- Add at most one brief sentence, and only when the title still needs a cause or next step, such as **Folder isn’t writable. Choose another location.**
- Offer at most one action, such as **Choose folder**. Drop **Try again** when a Save or retry button is already visible right below.
- Use **Couldn’t [verb] [thing]** with a curly apostrophe. Don’t use `Could not`, `Failed to`, `Unable to`, `Action failed`, or `An error occurred`.
- Map known causes to plain copy. Don’t show raw `error.message` as the title or body. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`.
- Use sentence case.
