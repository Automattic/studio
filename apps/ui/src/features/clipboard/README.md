# Copy actions

Keep copy feedback in the control that was activated.

| Surface | What to use | Feedback |
| --- | --- | --- |
| An icon beside a value, message, or code block | `CopyButton` from `@/features/clipboard` with the text and a translated action label, such as **Copy password** | The button shows a check and announces **Copied** briefly. It stays available to copy again. |
| A link to a location inside WordPress Studio | `CopyButton` with `appLink` and a translated label such as **Copy link to Language** | The link icon identifies an in-app destination. The button uses the same temporary checkmark and **Copied** announcement. Use the standard copy icon for content, site URLs, and public preview links. |
| A menu item that copies a URL | `CopyLinkMenuItem` from `@/features/clipboard` with the URL | Keep the menu open. A checkmark temporarily replaces the copy icon and **Copied** is announced. A failed write shows **Could not copy** in the row. Keep the label and the action available so people can retry or copy another link. The component supplies the icon and default **Copy link** label. Inside **Copy links**, pass the preview name as the label. |

For an existing text button, use `useCopyText( text )` and its `copied` state for inline feedback. Use the host clipboard through the shared control or hook so the action works in both the browser and desktop app. Confirm only after the write succeeds.

See the [preview links menu](../sharing/share-dialog/share-menu-item.tsx) and the [notification guidelines](../notifications/README.md).
