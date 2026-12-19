# Notifications

Use the [toast helpers](../../data/app-messages.ts) to report an operation and its outcome. Use the same ID when progress becomes a result so the notification updates in place.

Keep errors inside an open form, dialog, or panel on that surface. Use a [field error](../../../../../packages/ds/primitives/field/README.md) for one input and an [alert](../../../../../packages/ds/primitives/alert/README.md) for the form as a whole. A toast is never the sole feedback while the form or dialog is open.

- Start with one short title. For a routine success, **Import finished** is enough. For a failure with a known cause, put the specific problem in the title. Include the constraint the person needs to act, such as **File exceeds the {limit} upload limit**. Use the limit for that operation, including its unit. If the limit is unknown, **File too large to upload** still stands alone.
- For a failure, use **Couldn’t [verb] [thing]** with a curly apostrophe, such as **Couldn’t create the site**. Don’t use `Failed to`, `Could not`, `Unable to`, `Action failed`, or `An error occurred`.
- Stop there if the title makes the next step clear. Add a description only if omitting it would hide a consequence or a recovery step the person needs. For example, **Changes pulled** can need **The site couldn’t restart.** Telling someone to choose a smaller file after showing the upload limit repeats what the title already conveys.
- Keep it short. Say what happened in plain language plus a concrete next step when one exists. Never write a multi-sentence paragraph or a three-sentence error.
- Map known causes such as a full disk, a permission error, or being offline to plain copy with a recovery step. Don’t put raw `error.message` in the title or an unmapped description. Keep technical details and stack traces for logs.
- Avoid `Please`, `Sorry`, `Error:`, `Invalid`, `Unknown`, and `An error occurred`. Use sentence case. A single phrase or title has no trailing period. Two short sentences do.
- Leave the action out when the title is all the person needs. Omit **OK** and **Done**. The card handles dismissal.

## Choosing an action

Offer at most one action. Supply its label and handler. The card provides the button and its placement.

- **Undo** lets the person reverse a change that just took effect, such as [archiving a chat](../chats/chat-actions/index.tsx). Offer it when the previous state can be restored. For a partial success, undo only the items that changed.
- **Try again** reruns the failed operation with the same inputs. Use it when another attempt can help and is safe to repeat, such as [checking for an update](../../data/queries/use-app-update.ts). If the person must first change a setting or fix a file, explain that step instead. If the first attempt may have succeeded, resolve its status before offering a retry.
- Offer a result action when it saves the person a likely next step, such as **Copy link** after publishing a preview. Start the label with a verb and name its object when the verb alone is ambiguous, such as **Open site**.

The [preview notification](../../data/queries/use-sync-site.ts) shows **Preview ready** with **Copy link**. Only a warning adds a description. Copying briefly changes the label to **Copied** and leaves the link available to copy again.

Use the [update playground](../../dev/README.md) to check retry, download, and completion in light and dark mode.
