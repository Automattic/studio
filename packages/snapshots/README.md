# @studio/snapshots

Incremental snapshots of a folder in one SQLite file. A save stores only what changed since the latest snapshot. Site checkpoints (`apps/cli/lib/checkpoints.ts`) are built on it.

`openSnapshotStore( file, { parseMetadata } )` opens a store, whose `save`, `restore`, `list` and `delete` are documented on `SnapshotStore` in `index.ts`.

It knows only files, folders and symlinks, and imports no other workspace package. Something that is written to during a save, such as a running site's database, needs the source's `stable` hold to be read consistently.
