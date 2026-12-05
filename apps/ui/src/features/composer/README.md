# Composer command tray

The composer command tray shows actions and skills above the chat input. **Add** opens common actions and available skills. Typing `/` searches both, and `$` searches skills. Selecting an action runs it. Selecting a skill inserts its slash command into the draft so the person can add instructions before sending.

## Writing a row

- Give the title a short, sentence-case label without a period. Start actions with a verb where it reads naturally, as in **Add files**. Reuse the established name and icon when the same action appears elsewhere.
- Leave the description empty when the title tells the whole story. Add one short line when it explains a result, a trigger, or a choice someone needs to understand before selecting the row. End descriptions with a period.
- Use words someone would type to find the command. Search matches the command name, title, and description. Check the wording against what the action actually does and the terms used on its destination screen. For product terminology and voice, see the [WordPress Studio messaging framework](https://fieldguide.automattic.com/wordpress-com-messaging-guide/wordpress-studio-messaging-framework/).

| Title                | Description                          | Why                                    |
| -------------------- | ------------------------------------ | -------------------------------------- |
| Start site           |                                      | The title already names the action.    |
| Auto-start           | Start sites when you send a message. | Explains when it happens.              |
| Connect AI providers | Use a subscription or API key.       | Names the connection options.          |
| Performance audit    | Find what slows a page down.         | Explains what the audit helps uncover. |

## Adding or changing a command

Define composer actions and their availability in [composer-commands.ts](./composer-commands.ts) and wire selection in [composer.tsx](./composer.tsx). Built-in skill titles and descriptions live in the [shared slash command catalog](../../../../../packages/agent/protocol/slash-commands.ts). Keep the invocation name stable when editing the visible copy. Translate built-in labels and descriptions at call time.

Use [ComposerTray](./composer-tray.tsx) and the shared command sheet for the rows. Titles match the input text size. Descriptions sit inline in muted text, one type step smaller, with a 16px gap. Keep the existing row and icon sizes. Use the theme tokens for the corners so the tray’s top radius equals the row radius plus the inset.

Check the row from **Add** or slash search, wherever it is available. Confirm that keyboard selection does what the description promises and that longer descriptions fit or truncate in a narrow composer. Check appearance in light and dark.
