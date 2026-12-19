# Alerts and notices

Use `Alert` for a message that belongs to a form, dialog, or panel as a whole. A leading `svg` child becomes its icon.

```tsx
<Alert variant="destructive">
	<AlertTitle>{ __( 'Couldn’t create the site' ) }</AlertTitle>
	<AlertDescription>
		{ __( 'The folder isn’t writable. Choose another location.' ) }
	</AlertDescription>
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

Keep it short. Say what happened in plain language plus a concrete next step when one exists. Never write a multi-sentence paragraph or a three-sentence error.

- Start with a short title that names what happened, such as **Couldn’t create the site**.
- Add a description only when the title doesn’t already give the cause and recovery step. Keep it to one or two short sentences, such as **The folder isn’t writable. Choose another location.**
- Offer at most one action, such as **Choose folder** or **Try again**.
- Use **Couldn’t [verb] [thing]** with a curly apostrophe. Don’t use `Could not`, `Failed to`, `Unable to`, `Action failed`, or `An error occurred`.
- Map known causes such as a full disk, a permission error, or being offline to plain copy with a recovery step. Don’t show raw `error.message` as the title or body. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`.
- Use sentence case. A single phrase or title has no trailing period. Two short sentences do.
