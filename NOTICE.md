# Notices

The code and the artwork in this repository are under the MIT licence (see `LICENSE`), except for the third-party
material below, which keeps its own terms.

## Artwork
`assets/garden.jpg` and `assets/login-bg.webp` are AI-generated images, made using existing images as a reference for
style. They are offered under the same MIT licence as the code.

## Favicon
`favicon.ico` is the Tokyo Tower emoji (U+1F5FC) from **Noto Emoji** by Google, resized to 16, 32, 48 and 64 px. The
image resources of Noto Emoji are under the Apache License 2.0 (<https://github.com/googlefonts/noto-emoji>).

## Reading dictionary: JMdict
`assets/readings.json` is derived from JMdict, the property of the Electronic Dictionary Research and Development
Group (EDRDG), used under the Creative Commons Attribution-ShareAlike 4.0 licence. The derived file therefore stays under
CC BY-SA 4.0: if you redistribute it or a modified version, keep this notice and share it under the same licence.
See `assets/JMDICT-LICENSE.txt` and <https://www.edrdg.org/edrdg/licence.html>. Rebuild with `scripts/build-reading-index.mjs`.

## Fonts
- **Hanken Grotesk**: SIL Open Font License 1.1, `assets/OFL-HankenGrotesk.txt`.
- **Shippori Mincho** (Regular, Bold): SIL Open Font License 1.1, `assets/OFL-ShipporiMincho.txt`.

Both are self-hosted as WOFF2 files in `assets/`.

## Anthropic SDK
`vendor/anthropic-sdk.js` is a bundled, minified build of the official `@anthropic-ai/sdk` package (MIT licence),
included so the app needs no install step.
