# @studio/blocks-engine

Turns a page's HTML into block specs, with `blocksFromHtml`. The site's own editor serializes them (`serializeBlocks` in `packages/agent/core/block-validator.ts`), so the markup is what that site's WordPress writes. `adapterCss` returns the rules the blocks need to draw like the elements they replace, and `blockSelectors` widens the page's selectors to match the blocks.

It is browser-safe: it uses no Node APIs.

This package is planned to move into [Automattic/blocks-engine](https://github.com/Automattic/blocks-engine) as a small core that Studio depends on ([#7081](https://github.com/Automattic/studio/issues/7081)). Until then the two share no code: `studio create --from` uses that repository's PHP transformer, not this package.
