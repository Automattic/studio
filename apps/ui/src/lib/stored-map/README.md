# lib/stored-map

Values kept in this browser's storage, so they outlive the page: closing the app, reloading `studio ui` or Studio Cloud. Storage is best-effort: when it's full or unavailable, a value holds for the page only.

**Belongs here:** `createStoredMap`, `createStoredValue` and `useStoredFlag`, nothing else. **Doesn't:** the stored values themselves (composer drafts, panel widths), which live in the feature that owns them.

## Which storage

- **Data the backend holds** (sites, chats, settings): a query. The query cache already keeps a copy in browser storage, but only to draw something at startup: it expires after a day and empties when its shape changes.
- **State only this window has** (unsent composer text, panel widths, a collapsed group): this package. It's the only copy, so it never expires.
- **State every window or device should share** (a chat's queued messages): the connector, which keeps it on the backend.

## API

```ts
import { createStoredMap, createStoredValue, useStoredFlag } from '@/lib/stored-map';

// Values that change on every keystroke wait for a pause, or the page closing.
const drafts = createStoredMap< ComposerDraft >( 'studio-ui-composer-draft:', { delayMs: 500 } );
drafts.set( sessionId, draft );
drafts.get( sessionId );
drafts.delete( sessionId );
drafts.clear(); // every key under the prefix

const lastProvider = createStoredValue< string >( 'studio-last-publish-provider' );

const [ expanded, setExpanded ] = useStoredFlag( 'studio-ui-sidebar-group-sites', true );
```

Values are stored as JSON. A value stored as plain text by an older build reads back as that text.
