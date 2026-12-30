# Icons

Studio's custom icons, for what `lucide-react` doesn't draw the way the design wants.

**Belongs here:** a generic glyph. **Doesn't:** product artwork, app logos or illustrations, which stay with their feature.

## API

Each icon is a component that takes SVG props, exported from `@studio/ds/icons`.

```tsx
import { PinIcon } from '@studio/ds/icons';

<PinIcon className={ styles.icon } />;
```

Code that draws without React, such as the annotation script injected into the site preview, reads the shared paths from `@studio/ds/icons/paths`, so its pencil and plus match the components.

## Color

By default, an icon and the label it describes share one foreground color. Set `color` on their common parent and let the icon inherit it through `currentColor`. This keeps the pair in sync on hover, focus, press and selection.

Match the text the icon belongs to. For example, a warning icon beside a muted status uses the status color, even when the row title is brighter. Brand artwork can keep its own colors. Standalone indicators such as submenu chevrons follow the [control feedback rules](../primitives/README.md#control-feedback).

## Constraints

- One file per icon, named `<name>-icon.tsx`, re-exported from `index.ts`.
- Use the internal `Icon` component for stroked artwork on a 24px grid. It supplies the shared size, stroke, rounded caps and joins, and `aria-hidden`. Filled artwork keeps its original viewBox and uses `currentColor`.
- `ICON_SIZE` sets the 16px default for `Icon` and the app's `LucideProvider`; a component's CSS (or `size` on a lucide icon) sets another size.

`ReplyIcon`, `ChecklistIcon` and `FileImageIcon` use [Solar Linear](https://github.com/480-Design/Solar-Icon-Set) artwork by 480 Design, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They preserve Solar's 1.5px stroke.

`DragHandleIcon` uses the supplied six-dot artwork.

The shared interface icons also adapt Solar Linear artwork for a fixed 1.25px stroke. The distributed attribution is in `apps/ui/public/solar-icons-license.txt`.

`MapIcon`, `ExportIcon`, `FlagIcon`, and `TerminalPromptIcon` use supplied [RuneIcon](https://runeicon.com) artwork. `DownloadIcon` and `UpdateIcon` share the export glyph. `ModelsIcon` uses the RuneIcon cube for model selection and settings. `LoginIcon` and `LogoutIcon` use the same RuneIcon arrow. Log in points toward its label and log out points away in both reading directions.

`ClockAlertIcon`, `HandRaisedIcon` and `ShieldAlertIcon` use supplied RuneIcon artwork. The shield combines the shield outline and the warning mark.

`RuneChevronUpIcon` and `RuneChevronDownIcon` use the supplied RuneIcon chevrons. At 16px, their strokes match the 1.25px stroke of `SearchIcon` and `XIcon`.
