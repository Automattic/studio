# Dialog guidelines

Use a dialog when someone needs to complete a focused task or confirm a consequential action. Confirm before deleting or overwriting work. Confirm before archiving chats by default and offer **Undo** after archiving. If a file cannot be used, keep the form open and put the specific reason in a [notice](../../../../apps/ui/src/features/notifications/README.md).

Use the shared dialog corner radius and content inset for every standard dialog. In multi-panel dialogs, apply the inset within each panel.

Use `layout="compact"` for small forms, short messages with actions, and confirmations. The body and footer share the heading’s horizontal inset. Use `DialogFooter` for the actions and let the dialog supply the spacing around them. Put it last in the dialog, or last in a form that is, so the actions stay in view while a tall dialog scrolls.

Use `layout="illustrated"` for prompts with artwork above a centered title, description, and actions. Pass the artwork to `DialogHeader` as `illustration`.

## Actions

When a step needs a primary button, follow the shared [button hierarchy](../README.md#button-hierarchy). Reserve filled **accent** buttons for creating, saving, sending, logging in, and launching. In **Invite a friend**, use **outline** or **neutral** for **Copy link** because it copies an existing URL. Use **destructive** for a primary action that deletes, discards, or overwrites work.

| Title                         | Primary action | Why                                                          |
| ----------------------------- | -------------- | ------------------------------------------------------------ |
| Rename section                | Save           | Saves an edit to an existing item.                           |
| Set up your WordPress         | Create site    | Creates a site with the chosen settings.                     |
| Start a new chat with Sonnet? | Start new chat | Names what happens when the model changes.                   |
| Delete chat?                  | Delete         | The question already identifies the target.                  |
| Overwrite Bakery?             | Overwrite      | Names the site at risk and matches the verb in the question. |

Group footer buttons at the trailing edge with the shared footer gap. In a form or confirmation, place outline **Cancel** immediately before the primary button. Keep progress indicators and status messages above or before the whole group. A read-only dialog or an immediate-save settings panel can use the header close control alone.

## Titles and descriptions

- Use `DialogBackButton` for Back and `titleAlign="center"` on `PanelHeader` when it leads a standalone title. Use `actionsPlacement="inline"` to place actions next to Close when there is room. Keep breadcrumb titles next to their breadcrumb controls.
- Use sentence case. Name the task in a form title and ask a direct question in a confirmation. Name the affected site or publishing destination when a mistake would be costly. For a single chat or section, its type is usually enough. For a bulk action, give the count.
- Put the explanation together under the title, before the first control. Write one useful sentence ending in a period. Add a second when it explains a consequence the person needs to know. Keep field labels, help, and validation errors with the control they describe. **Set up your WordPress** opens directly on its labeled fields.
- When a dialog has a single entry field and the title makes its purpose clear, omit the visible field label. For **Rename site**, show the current name in the input and give it the translated accessible name **Site name** with `aria-label`. Keep visible labels when there are multiple fields or the control needs its own explanation.
- Explain the task in the person’s terms. For **Rename section**, give a tip about organizing sites. “Group sites by client or project.” When switching models starts a new chat, explain where earlier messages stay.
- **Avoid English orphans.** Check the rendered title and description at both desktop and narrow widths. If a single word sits alone on the last line, shorten or rephrase the copy and check again. Use the shared dialog wrapping and let translations wrap naturally.

## Focus and dismissal

- Show an enabled, accessibly labeled **×** in the header. Before submission, **×**, Escape, and a backdrop click all act as **Cancel**. If leaving would lose substantial edits, each route opens the same discard confirmation. Dismissing that confirmation keeps the draft.
- Focus the first relevant input and select the existing text for a rename. In destructive confirmations, focus **Cancel** so an immediate Enter is safe. In an informational dialog, focus the close control or, for longer content, the heading. Return focus to the opener or its logical successor.
- Keep a quick save open until it succeeds or the person dismisses it. Prevent double submission and keep the primary button’s width stable. Once work is accepted, closing the dialog lets it continue. **Cancel** may be disabled when cancellation is impossible. **×**, Escape, and backdrop dismissal stay available.
- Preserve the draft after a failed save. Use a [field error](../field/README.md) for one input or an [inline alert](../alert/README.md) for a problem with the whole dialog. If the person already closed the dialog, report the failure once in a notice. For longer operations, show progress where the person can follow it after dismissal.

Use the shared [dialog, field, and button primitives](../README.md). Use the alert-dialog role for confirmations that warrant an interruption.
