# Settings

Use the shared [settings row and controls](settings-view/rows.tsx) for app and site preferences.

## Organizing settings

- Choose the scope first. **App** holds preferences shared across sites, including defaults for new sites. **Site** holds configuration for the selected site.
- Use a sidebar tab for a destination someone would look for by name, such as **Appearance** or **Development**. Try placing a new preference in an existing destination first.
- Within a tab, group controls people would look for or change together. Give every fieldset a visible, sentence-case legend that names the controls it groups. Use the shared muted control-label size, including for the first fieldset. For example, **General → Default apps** groups **Code editor**, **Browser**, and **Terminal**. The heading supplies “Default” for all three rows. The group title provides the fieldset legend. Review peer controls together. When they need the same context, write it once under the legend, end it with an inline **Learn more** link to the relevant guide, and keep each row to its label and control. Aim for one line of English row help at the standard dialog width. Let longer translations wrap. Reserve row-specific help for a distinct consequence or requirement. A standalone row can use its own label.
- Give each independent decision its own `SettingsRow`. Use a switch for an on/off preference, a select for one of several named values, an input for a value the person supplies, and a button for an action such as **Reset interface**. Put a dependent control immediately after the setting that enables it.
- Use the standard outline button for standalone settings actions, including icon-only overflow menus. Use the compact ghost button for inset actions inside a control. Keep inline help links and grouped toolbar actions in their usual variants.
- Leave 8px between side-by-side controls in a settings fieldset, including a path and its button. Keep compact controls beside their labels. Use a stacked row when an input needs room to show or edit its value, such as a directory path.

Use a settings row for a control, action, or status value such as a balance meter. Put explanatory copy with the item it explains. Avoid standalone rows that contain only introductory text.

## Usage and credits

Send **Add credits** actions to the purchase controls in **Settings → Usage**. A person chooses a pack before **Buy credits** opens WordPress.com checkout. Prefer the $20 pack when offered and use the available prices and currency from the service. Explain where checkout happens beneath the primary action.

Keep balances separate from purchase controls. Show the one-time free allowance with its remaining amount, percentage, and progress bar. Show purchased credits as the number remaining.

## Writing a row

Use **composer** when a setting refers to where someone drafts a message or stages annotations.

- Give a picker a short noun label, such as **Interface theme**. Let the picker show its choices.
- For a switch, describe what happens when it’s on. **Show chat when a site starts** makes clear which event triggers the change. Give the control the same accessible name as its visible label.
- Start with the label and control alone. Add a sentence only if someone needs another detail to choose confidently. **Reset interface** keeps “Restore default panel widths, theme, colors, and interface settings.” so people can see what they’ll reset.
- Explain scope when it could be mistaken for a system-wide preference or a change to every site. Name the affected action or sites.
- When renaming a row, update the [Settings search catalog](../../data/settings-sections.ts) and preserve its setting ID so existing links still work. Use search aliases for familiar terms or option names that no longer appear on screen.

## Models

- Group connected and available providers separately. Put the default provider first, then sort by name. Put Local LLM last.
- Use the same Connect action from Settings and the composer. Filter methods by what the current host supports. One method opens directly. Multiple methods open a chooser. Browser sign-in, a masked API key, and a local server address each use their own existing flow.
- Keep connected-account actions in the outline ellipsis menu. Name the action precisely, such as **Replace API key…** or **Edit connection…**.
- Keep pinned models in their provider lists. Show a visible pin control at the right edge in either state. In **Pinned**, use a leading drag handle to order models across providers. Leave 8px between the pin and an adjacent switch or Effort select.
- Offer an Effort default only for pinned models that support it. Apply it when starting a chat. A change in the composer belongs to that chat.
