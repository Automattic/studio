# lib/stored-map

A map whose values are also kept in this browser's storage, so they outlive the page: closing the app, reloading `studio ui` or Studio Cloud. For per-window conveniences such as unsent composer text. State every window or device should share goes through the connector instead, like chats' queued messages.

**Belongs here:** `createStoredMap`, nothing else. **Doesn't:** the maps themselves (`composer` drafts), which live in the feature that owns them.

## API

```ts
import { createStoredMap } from '@/lib/stored-map';

const drafts = createStoredMap< ComposerDraft >( 'studio-ui-composer-draft:' );

drafts.set( sessionId, draft ); // stored after a pause, or when the page closes
drafts.get( sessionId ); // from memory, else from storage
drafts.delete( sessionId );
```
