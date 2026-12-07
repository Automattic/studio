# Composer command tray

The composer command tray shows actions and skills above the chat input. **Add** opens common actions and available skills. Typing `/` searches both, and `$` searches skills. Selecting an action runs it. Selecting a skill inserts its slash command into the draft so the person can add instructions before sending.

## Writing a row

- Give the title a short, sentence-case label without a period. Start actions with a verb where it reads naturally, as in **Add files**. Reuse the established name and icon when the same action appears elsewhere.
- Write the title first and leave the description empty by default. Read the row with the description removed. What would someone lose that matters before they choose it? If the answer is nothing, ship the title alone. If a detail matters, write just that detail in one short sentence ending in a period.
- For **Start site on next send**, drop “Start this site when you send your next message.” The title already gives both the action and its timing. **Auto-start** benefits from a description because its title leaves the trigger unclear.
- Use words someone would type to find the command. Search matches the command name, title, and description. Check the wording against what the action actually does and the terms used on its destination screen. For product terminology and voice, see the [WordPress Studio messaging framework](https://fieldguide.automattic.com/wordpress-com-messaging-guide/wordpress-studio-messaging-framework/).

| Title                  | Description                          | Why                                    |
| ---------------------- | ------------------------------------ | -------------------------------------- |
| Start site             |                                      | The title already names the action.    |
| Auto-start             | Start sites when you send a message. | Explains when it happens.              |
| Connect more providers | Use a subscription or API key.       | Names the connection options.          |
| Performance audit      | Find what slows a page down.         | Explains what the audit helps uncover. |

## Adding or changing a command

Define composer actions and their availability in [composer-commands.ts](./composer-commands.ts) and wire selection in [composer.tsx](./composer.tsx). Built-in skill titles and descriptions live in the [shared slash command catalog](../../../../../packages/agent/protocol/slash-commands.ts). Keep the invocation name stable when editing the visible copy. Translate built-in labels and descriptions at call time.

Use [ComposerTray](./composer-tray.tsx) and the shared command sheet for the rows. Titles match standard dropdown items. Descriptions sit inline in muted text, one type step smaller, with a 16px gap. Keep the existing row and icon sizes. Use the theme tokens for the corners so the tray’s top radius equals the row radius plus the inset.

Check the row from **Add** or slash search, wherever it is available. Confirm that keyboard selection does what the description promises and that longer descriptions fit or truncate in a narrow composer. Check appearance in light and dark.

## Model picker

Show available pinned models in their saved order. If the active model is unpinned, show it after the pins while it is active. Only the active model has a checkmark. Put remaining available models in a searchable **Other models** submenu, with the provider name at the trailing edge. Reveal the pin action at the end of a model row on hover or keyboard focus. Use an outline pin to add the model and a filled pin to remove it. On the active row, swap the checkmark for the pin in the same space when the row is hovered or the pin has keyboard focus. On touch devices, keep the pin visible beside the checkmark. Pinning keeps the current model selected. Show each model once. Omit unavailable models and empty model groups.

Show **Effort** only for models that support it, with the effective value at the trailing edge. In the closed picker, show the effort beside the model name only when it overrides the default. Keep **Connect providers** and **Manage models…** at the bottom of **Other models**. Show **Connect providers** only when a provider can be connected, and show search only when there are models to browse. **Manage models…** stays available when every model is pinned.
