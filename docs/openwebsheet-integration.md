# OpenWebSheet integration boundary

LaLaMoz uses OpenWebSheet as a reference for a professional spreadsheet ribbon
and rectangular grid, not as an executable dependency.

## What is reused

- The existing `assets/js/magicbox-engine.js` Pratt parser, bounded interpreter,
  dependency graph, Persian command conversion, AI-plan validation and
  `aop.magicbox.v1` persistence remain the source of truth.
- `assets/js/magicbox-view.js` keeps the existing prompt composer, AI workflow,
  cell editor, clipboard, undo/redo and RTL/fullscreen behavior.
- The ribbon has Home, Formulas, Data, View and About tabs. View switches between
  the compatible lane/cards surface and the rectangular OpenWebSheet-style grid.
- The desktop ribbon and quick toolbar are used at every width, including
  phones; there is no compact mobile toolbar or advanced drawer. Below 1200px
  the ribbon groups and quick actions pan inside bounded inline scrollports so
  the spreadsheet keeps a useful height. On phones, entering the Mini Excel
  region temporarily switches the document viewport to a 1280px desktop layout
  at scale 1; the visual viewport pans horizontally instead of shrinking the
  desktop layout. The Magic Box board and guide remain in the normal
  device-width viewport, and leaving the region restores the original viewport
  meta value. The normal phone lane/card rules remain in effect outside that
  region. Rectangular rows use an independent 56px minimum; formula results sit
  below the cell reference so they do not add another row, and the lane editor
  keeps its saved card height.
- Formatting supports safe font, color, alignment, number and border values.
  Merge metadata is presentation-only: covered cells and their formulas remain
  in the region. Structural edits clear stale merge ranges without deleting
  cell data.

## Security boundary

OpenWebSheet's `src/lib/core/formula/Evaluator.ts` uses `eval` and is **not**
copied, imported or relaxed into LaLaMoz's CSP. `.ows` files are handled as
JSON data only. On import, cell text is parsed again by LaLaMoz's safe formula
parser; evaluated values and references from the file are not executed. On
export, formula-like untrusted text is escaped so opening the file in upstream
software cannot turn it into executable formula input.

The OpenWebSheet MIT notice (Copyright (c) 2019 Siamand) is preserved in
`THIRD_PARTY_NOTICES.md`.

## Checks

```sh
node --test scripts/test_magicbox_pro.mjs
AOP_JSDOM=/tmp/browser-env/node_modules/jsdom/lib/api.js \
  node --test scripts/test_magicbox_ui.mjs
node scripts/test_css_sanity.mjs
node scripts/test_csp_hashes.mjs
```

Browser geometry tests should be run with the repository's Puppeteer/Chromium
setup when available; a jsdom pass is not a substitute for physical-device or
real-browser responsive validation.
