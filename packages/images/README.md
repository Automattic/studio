# @studio/images

Reads, writes and edits images in plain TypeScript and WebAssembly, so it behaves the same in Node and in the browser. It knows nothing about WordPress Studio, and imports no other workspace package.

An image is one of two things:

- **A file**: the bytes of a PNG, JPEG or WebP, as a `Uint8Array`.
- **`Pixels`**: a decoded image, `{ data, width, height }`, with four bytes a pixel (RGBA).

`decode` and `encode` go from one to the other, and the edits take `Pixels` and return new ones. No function changes the image it's given.

| Function                                             | What it does                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `imageType( bytes )`                                 | `'image/png'`, `'image/jpeg'` or `'image/webp'`, read from the bytes themselves, or `undefined` for anything else         |
| `decode( bytes )`                                    | A file as `Pixels`. Throws when it's none of the three formats                                                            |
| `encode( image, type, quality? )`                    | `Pixels` as a file. `quality` goes from 0 to 100 for JPEG and WebP (86 unless you say otherwise), and PNG ignores it      |
| `crop( image, { x, y, width, height } )`             | Part of an image. The box is rounded and kept inside the image                                                            |
| `resize( image, { width, height? } )`                | An image at another size. Without a `height` it keeps its proportions                                                     |
| `compose( { width, height, background? }, layers? )` | Images laid on a canvas in order, as `{ image, x, y }`. `background` is a `#rrggbb` color, and none leaves it transparent |

```ts
import { compose, decode, encode, resize } from '@studio/images';

const photo = resize( await decode( bytes ), { width: 800 } );
const framed = compose(
	{ width: photo.width + 40, height: photo.height + 40, background: '#ffffff' },
	[ { image: photo, x: 20, y: 20 } ]
);
const file = await encode( framed, 'image/webp', 82 );
```

## What belongs here

An operation that makes sense for any image, and that more than one caller could use. What reads a meaning into the pixels stays with the code that needs it, such as finding where a painted section ends (`packages/agent/core/designer`), and so does a choice such as the format WordPress Studio keeps generated images in (`packages/providers`).

## Codecs

Encoding and decoding use the [jSquash](https://github.com/jamsinclair/jSquash) codecs, each loaded the first time it's needed. In Node they read their `.wasm` files from their own package folders, so an app that bundles this package keeps `@jsquash/*` external and lists it in its own `dependencies`, as the CLI does.
