# Dialog guidelines

Use a dialog for a focused task or a decision that needs the person’s attention. For a fully reversible archive, apply the change immediately and offer **Undo** in a notification. Ask for confirmation before permanent deletion or overwriting work. If a selected file cannot be used, show a notice with the reason and keep the picker or form available.

## Title and description

Give dialogs a short, sentence-case title. Group explanatory copy in one description directly below the title, before any inputs. Keep labels, field-specific help, and validation errors with their controls. The Add site setup form uses its field labels and help directly, without an introductory description. Use an action title for a form (**Rename chat**, **Add site**) and a direct question for a confirmation (**Delete chat?**). For a read-only dialog, name its subject.

Check English titles and descriptions at desktop and narrow widths. Shorten or rephrase copy that leaves a single word on its last line. Usually one complete sentence ending in a period is enough. Give a practical tip, explain a consequence, or resolve uncertainty. **Rename chat** can say “Keep the name short and recognizable.” For deletion, say what will be lost. Add a second sentence about permanence when it matters and is true.

Name the affected site or publishing destination when choosing the wrong one matters. Identify a single chat or sidebar section by its type unless the target is ambiguous. For a bulk action, give the count. The title identifies the target, the description explains the scope, and the button says what the click does.

## Footer and button copy

Group footer buttons at the trailing edge with the shared footer gap. Put status messages or progress indicators above the actions or before the entire group. Use one primary action at the end of the footer. For a form or decision, put an outline **Cancel** immediately before it. A read-only dialog or a settings screen that saves immediately can use its close control alone.

| Dialog title        | Primary button | Variant                    |
| ------------------- | -------------- | -------------------------- |
| Rename chat         | Save           | `accent`                   |
| Add site            | Add site       | `accent` on the final step |
| Create section      | Create section | `accent`                   |
| Delete chat?        | Delete         | `destructive`              |
| Overwrite “Bakery”? | Overwrite      | `destructive`              |

Use the accent variant for the primary action on each dialog step, including **Save**, **Continue**, and **Done**. Use **Save** for edits to an existing item. For creation, include the noun when it clarifies what will be added. Give supporting actions such as choosing a file a secondary treatment.

For deletion, discarding edits, or overwriting work, use the destructive variant on the primary button only. Match the verb in the question. **Delete** works when the title identifies the target. Keep the noun when it clarifies the effect, as in **Replace preview**.

## Dismissal, focus, and pending work

- Always provide a visible, enabled **×** at the top right with an accessible close label. **×**, Escape, and clicking the backdrop dismiss both ordinary dialogs and confirmations. Before submission they have the same effect as **Cancel**. Dismissing a quick rename drops the draft. If closing would lose substantial edits, offer a discard decision consistently from every way out.
- Focus the first relevant input when a form opens. For a rename, select its existing value. Focus **Cancel** in destructive confirmations so Enter is safe on open. In a simple informational dialog, focus the close control. For longer content, focus the heading. Return focus to the opener or a logical successor when it no longer exists.
- For a quick save, keep the dialog open until success unless the person dismisses it. Prevent a second submission and keep the primary button’s width stable as its loading indicator appears. Cancel may be disabled once cancellation is impossible. The **×**, Escape, and backdrop still dismiss the dialog. Closing after submission lets the accepted operation continue.
- Preserve the entered value if a save fails while the dialog is open. For a field error, place `FieldError` directly below the input inside the same `Field` and associate the message with the input using `aria-describedby`. If the person has already left, report the failure in a notification. Keep success quiet when the result is visible. For longer operations such as publishing, close after the operation is accepted and show progress and any real cancellation action where the person can follow it.

## Implementation

Use the shared dialog [primitives](../README.md). Forms and confirmations share their visual structure. Preserve the accessible alert-dialog role for decisions that warrant an interruption. Use the field, footer, and button primitives for consistent focus, spacing, and control states.
