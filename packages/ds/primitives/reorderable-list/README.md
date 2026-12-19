# Reorderable lists

Use `ReorderableList` when someone can drag rows into a new order. Pointer dragging and keyboard reordering both call `onReorder`. Pass `getItemLabel` so the list can announce the moved row’s new position.

## Handle or whole row

- Pass `handleSelector` when only a grip or other handle should start a drag. Keyboard reordering then works only while that handle is focused. Advertise `aria-keyshortcuts="ArrowUp ArrowDown"` on the handle.
- Pass `headerSelector` to drag a section by its header. Keyboard reordering follows the same handle rule.
- Omit both when the whole row is the drag target, as with sidebar site and pin rows. `ArrowUp` and `ArrowDown` then move the row when it or its first button or link has focus. Pass `aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }` to that primary control so it advertises the keys only while reordering is available. Keep `Shift+Arrow` free for range selection.

## Guardrails

- Set `disabled` while rows cannot move, including during multi-select. Disabled lists ignore pointer drags and keyboard reordering.
- Pass `excludeSelector` for nested controls that must keep their own pointer and keyboard behavior, such as a row’s actions menu.
- Whole-row lists also leave `ArrowUp` and `ArrowDown` alone when focus is in an editable field, an open menu or dialog, or a secondary control in the row.
- After a keyboard move, focus stays on the moved row.
