# Primitives

The UI primitives: Button, IconButton, Dialog, Menu, Popover, Select, Field, Tooltip and the rest, built on Base UI and styled with the theme tokens. Also small app-agnostic components that several features use: CodeBlock (Shiki highlighting in the current color scheme) and ResizeHandle.

**Belongs here:** a control or visual that knows nothing about Studio. **Doesn't:** anything that reads data, calls the connector, or knows about sites, chats or notices. That goes in the feature that owns it.

## API

Everything is exported from `@studio/ds`. Compound primitives are namespaces.

```tsx
import { Button, Menu, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';

<Menu.Root>
	<Menu.Trigger render={ <Button variant="ghost">Options</Button> } />
	<Menu.Popup>
		<Menu.Item onClick={ rename }>Rename</Menu.Item>
	</Menu.Popup>
</Menu.Root>;
```

## Which primitive

- An action: `Button`. Icon only: `IconButton`, whose `label` is also its tooltip. A link inside copy: `Button variant="inline-link" size="inline"`.
- For a short list of actions, use `ActionList.Root` with an accessible name and an `ActionList.Item` for each button. Each row has an icon, a label, an optional description and a trailing chevron. Pass `trailing={ null }` to omit the chevron. Use `compact` in narrow popovers to truncate long text and reduce the description size. Keep explanations outside the list and let the surrounding panel supply the surface.
- A toolbar mode toggle: `ToolbarButton` or `IconButton` with `variant="accent-ghost"` and `aria-pressed`. Use `highlightOnToggle={ false }` for a panel disclosure whose resting appearance stays the same while open. Keep its ARIA state and its pointer and keyboard feedback.
- A form row: `Field` with `FieldLabel`, `FieldDescription` and `FieldError`, grouped in a `FieldGroup`. Text: `Input` and `Textarea` ([input guidelines](input/README.md)), or `InputGroup` for buttons and icons inside the border ([input group guidelines](input-group/README.md)). Follow the [field guidelines](field/README.md) for labels, descriptions, `aria-invalid`, and error copy.
- Dismiss controls: `DismissButton` for the small floating close button on notifications and attachments; its `label` supplies the tooltip. `AttachmentRemoveButton` is its attachment alias.
- File drops: `DropOverlay` for drag feedback, with a translated action label as its children; `DropZone` for a file picker's resting placeholder, with an icon, title, description, and file-selection controls. `<DropZone compact>` uses text-xs and tighter caption spacing for compact areas. Feature code owns file handling.
- A choice: `Select` ([select guidelines](select/README.md)), `Combobox` to check several items in a long, searchable list, `Switch` for on/off, `Checkbox` in forms, `Tabs` for sections or a scope switch, `Slider`. A question with options: `Questionnaire`.
- A color: `ColorPicker`, with a controlled six-digit hex `value`, `onValueChange` for live previews and `onValueCommitted` for saves. Its editable hex field opens a saturation/brightness and hue popover.
- A modal: `Dialog` with `DialogContent`. All dialogs share the settings dialog’s popover surface, popover-border outline, small shadow, and rounding. Dialog sidebars use the same background as their content. Settings field groups share the same muted fill in both color schemes. Use `layout="compact"` for small forms and messages. Use the same layout with `AlertDialog` when the confirmation warrants an interruption. Two panes: `DialogPanel`. Its optional `footer` accepts a `DialogFooter` outside the scrolling body, using the standard dialog inset.
- Dropdowns and context menus follow the [menu guidelines](menu/README.md).
- Drag-and-drop lists follow the [reorderable list guidelines](reorderable-list/README.md).
- Floating: `Menu` (right click: `Menu.ContextMenuRoot`), `Popover`, `Tooltip`. Use `Popover.Title` and `Popover.Description` for the shared informational text styles: 14px title at medium weight, 13px muted description, and a 4px gap, matching the empty notification popover.
- Use `<Popover.Popup variant="compact">` for a short action over selected content. It provides a 4px inset and smaller corners around a 28px `<Button variant="ghost" layout="inline">`.
- Shortcut hints: `TooltipShortcutContent` lists action labels with right-aligned key labels and a divider between actions, as used by annotation and chat send controls.
- Feature education: `FeaturePopover` composes `Popover` with an optional badge, dismiss action, and footer. Use `Navigation` for Next/Skip and step text. The caller owns opening, progression, dismissal, and persistence; the card supports both hover hints and controlled onboarding steps.
- Status: `Alert`, `Empty`, `Skeleton`, `Spinner`, `Progress`, `Badge`, `NotificationDot`. Follow the [alert guidelines](alert/README.md) for inline alerts and notices. Attachment labels: `AttachmentChip`, with `font="mono"` for element references. Add `AttachmentChipTrigger` to open a preview, with `AttachmentRemoveButton` as its sibling.
- Use `Badge` without a variant for metadata. Its muted background sits one step above the surrounding surface, including on highlighted rows.
- Sidebar groups and rows: `SidebarGroup`, `SidebarMenu`, `SidebarMenuButton`.
- Logos: `LogoTile` frames a brand's logo, an SVG document in its colors, like an app icon `--app-icon-size` wide, or puts an icon on a muted tile when there is none.
- Pair `PreviewFrame` with `PreviewImage` for a 16:10 screenshot. Keep placeholders flat with a muted fill. The frame adds its inset outline and shadow only when the image loads. For other images, compose `imageOutline` from the theme recipes on a positioned wrapper so the 1px inset overlay follows its radius and draws over the image at 12% foreground opacity. `imagePreviewFrame` adds the shared preview shadow.
- `Trace` and its line, icon, title, details and collapsible parts present compact activity rows with aligned details. `CodeBlock variant="plain"` keeps highlighted input and diffs on that surface.
- Also `CodeBlock`, `ResizeHandle`, `MarqueeLabel` (a long label that scrolls on hover), `CommandSheet` (slash commands), `Kbd` and `VisuallyHidden`.

When none fits, add one here rather than styling a `div` in a feature.

See the [dialog guidelines](dialog/README.md) for titles, descriptions, actions, dismissal, and keyboard focus. See the [field guidelines](field/README.md) for form rows and field errors, the [input guidelines](input/README.md), [input group guidelines](input-group/README.md), and [select guidelines](select/README.md) for text fields and choosing a value, and the [alert guidelines](alert/README.md) for inline alerts and notices.

## Button hierarchy

See the [button guidelines](button/README.md) for accessible names, tooltips, sizing and loading states.

- Reserve filled `accent` buttons for top-tier primary actions: create, save, send, log in, and launch. Examples include creating a site, saving a rename, sending a chat message or annotation, **Log in to WordPress.com**, and **Choose a plan and launch**.
- Review each button by what clicking it does. Use `outline` or `neutral` for **Copy link**, **Continue** when it only advances a step, and **Done** when it only dismisses a dialog. This applies even when the button is the only action in the footer.
- Use `destructive` for a primary action that deletes, discards, or overwrites work.
- Use `outline`, the default for `Button`, for supporting actions such as **Cancel** and **Resume**. The header **Publish** menu trigger uses the filled `neutral` variant.
- Use `ToolbarButton` for labeled toolbar actions and `IconButton` for icon-only actions. Both default to ghost in the header, chat, browser and responsive toolbars. Use `SidebarIconButton` for sidebar actions such as Archive and More. It defaults to `muted-ghost`.
- For a quiet destructive action, add the `destructive` prop to a quiet `Button` or `IconButton`. Its foreground changes on hover, press and keyboard focus. Use link variants in running text.

## Control size and spacing

- Use the standard 32px height for buttons, menu and select triggers, single-line inputs, navigation rows, and single-line menu options. A row with a description can grow. Queue actions, including Steer and Resume, use the standard size.
- Use a 2px gap between neighboring controls in a header, tab strip, toolbar or composer action group, and between stacked navigation rows. Dropdown menus, submenus and select lists have a 0px gap between items. The sidebar Back and Forward controls and the right-side actions in each sidebar section header also touch.
- Use the header **Publish** button as the text-only reference. Text has 10px padding inside the 1px border. The header site menu shows the icon treatment. Leading icons and trailing chevrons sit 8px from the outer edge, with 6px between icon and label. Ghost controls reserve the same border space. Center standalone icons in their square buttons.
- For a leading icon in a labeled `Button` or `ToolbarButton`, put `data-icon="inline-start"` on the icon or the wrapper that is a direct child of the button. For example, use `<Button><DownloadIcon data-icon="inline-start" />{ __( 'Download' ) }</Button>`.
- Inside one menu or select list, align labels in one column. If any row has a leading icon, reserve its space in every row. App logos count as leading icons. Trailing pins, checks and chevrons occupy the trailing edge. A list with only trailing icons keeps the normal text inset. Selects supply their own chevron. Use the same indicator for a labeled menu of choices.
- Apply `data-control-shape="round"` to the composer input so its controls inherit pill corners and the shared padding and icon gap.

### Inset and larger actions

- Center a 24px inset action in its 32px parent. Place field actions such as Show password and Copy together in a trailing `InputGroupAddon`, with 2px between their click targets. It and `SidebarMenuActions` size their buttons automatically. Single-line inputs fade each edge only while text is clipped there.
- Give independent actions separate click targets, as with a tab and its close button. Use `<Kbd variant="inset">` for a shortcut inside a button, as in preview tools and chat questions. The keycap shares the button’s target and adjusts its contrast on hover. Use `Menu.Shortcut` for menu rows.
- Set `data-control-size="compact"` once on a compact group or use `<IconButton size="compact">` for one inset action. The responsive preview toolbar uses the compact group for its pickers, dimension fields, rotate button and close button.
- The Publish footer uses `data-control-size="lg"` for 36px buttons. Use `<Button size="xl">` for prominent 44px actions such as **Create account** and **Start here**.

### Control labels and navigation states

| Surface                                                       | Label size         | Weight |
| ------------------------------------------------------------- | ------------------ | ------ |
| Standard button, select trigger, dropdown or submenu option   | 13px (`--text-xs`) | 450    |
| Labeled toolbar button                                        | 13px               | 400    |
| Workspace sidebar item, Settings or Add site vertical tab     | 14px (`--text-sm`) | 400    |
| Workspace sidebar section heading, browser preview tool label | 14px               | 450    |
| Header site name                                              | 14px               | 500    |

Use the same row styling for workspace sidebar items and vertical sidebar tabs. Their icon spacing, hover, keyboard focus and selected treatment match. The active row uses `--primary` text on the `--muted` background. Align sidebar section titles with the leading icons below them.

## Control feedback

- A button, trigger, or menu item has one hit area. Its icon, chevron, selection check, and shortcut hint are part of that area. Use the parent control’s shared hover, pressed, and keyboard states. Keep passive elements free of their own hover fill, ring, motion, or pointer target.
- [Match an icon to its label](../icons/README.md#color) in every control state. Mark passive trailing indicators such as chevrons with `data-icon="inline-end"` to get the shared muted foreground, including on highlighted rows. Selection checks use foreground. Filled buttons derive their trailing icon color from the button’s own foreground and fill.
- Give an affordance that runs its own action a separate control with an accessible name and its own hover and focus states. Place it beside the primary action in the DOM, as with Copy and Show password in an input group. Keep both actions reachable by keyboard and touch.

## Spacing and corners

- Use the theme's space and radius scales. Pick the component's `size`, `variant` or `layout` for its role. Menu, command, dialog, composer toolbar and notice insets have independent defaults.
- For nested surfaces that follow the same edge, use one inset for padding and the radius calculation. Subtract padding and any layout border from the outer radius, clamping at zero. A menu starts from the row radius and adds its inset to get the popup radius. Shadow outlines occupy no layout space.
- Overlays that paint the same edge use the same radius. Flush joins can have square corners. Derive a radius from the inset where both edges meet the same corner. Controls farther from that corner and deliberate circles or pills use their own shape.

## Restyling

Styles sit in the `ui` cascade layer, so a feature's CSS module overrides them without specificity tricks. That makes one-screen overrides easy, and they are how screens drifted from the design.

- Pick a `variant` and `size` first. If none matches, add one here. Fix shared sizing and appearance here so each caller picks them up.
- From a feature, pass `className` for layout: placement, width, margins, grid and flex.
- Use `--motion-duration-feedback` and `ease` for pointer-driven button color and fill changes. Keyboard focus, menu highlights, sidebar rows and segmented-tab labels respond immediately.
- Compose the shared focus styles in `focus.module.css` for keyboard-focusable controls. Use the chat composer’s accent edge at the control’s perimeter, following its own corners. Accent and neutral buttons, checked switches, and checked or indeterminate checkboxes use the accent ring with a 1px gap. Filled destructive buttons use a destructive ring with the same gap. Slider thumbs fill that gap with the surrounding surface color so the track stays visually separate from the ring. Invalid inputs and textareas keep their destructive border color for the thicker inset focus ring. Grouped fields show one edge while editing, and actions inside the group show their own. Keep selection visible when focus moves. Menu and listbox options use their highlighted row to show the current keyboard target.
- Change a button's fill with `--button-background`, `--button-hover-background` or `--button-hover-color`, not `background-color`.
- Set `--sidebar-unread-label-weight` on a sidebar group or row to emphasize labels followed by a notification dot, or `--sidebar-idle-action-opacity: 0` on a group to make its trailing row actions hover- and focus-only.
- Size a `LogoTile` with `--app-icon-size`, which app icons share, so a fallback tile matches the icon it stands in for.
- Button size determines its corner radius. Shared primitives own exceptions such as circular buttons and concentric surfaces. Feature styles can read the control metrics for layout.

## Constraints

- One folder per primitive: `index.tsx` and its `style.module.css`.
- Colors, type, radius and motion come from the tokens in `@studio/ds/theme`.
- CodeBlock loads Shiki lazily on first render, with a fixed set of languages in `code-block/highlight.ts`. Add a language there.
- Imports the other folders of `@studio/ds` through their entries, and libraries. No `@tanstack/*`, `@wordpress/ui` or `@wordpress/components` (lint-enforced).
