# Credits

DevTools Suite is built on the open-source work below. All of it is served with the app and runs in the browser.
Exact versions are in `package.json`. `npm run build` also writes the full license texts of the bundled
packages to `dist/3rdpartylicenses.txt`.

## The app

| Used for | Project | License |
|---|---|---|
| Framework, components | [Angular](https://github.com/angular/angular), [Angular Material and CDK](https://github.com/angular/components), Zone.js | MIT |
| Events and async | [RxJS](https://github.com/ReactiveX/rxjs) | Apache 2.0 |
| Base styles | [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | MIT |
| Text font | [Inter](https://github.com/rsms/inter), via [Fontsource](https://github.com/fontsource/font-files) | SIL Open Font License 1.1 |
| Code font | [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), via Fontsource | SIL Open Font License 1.1 |
| Icons | [Material Symbols](https://github.com/google/material-design-icons) © Google LLC, via [material-symbols](https://github.com/marella/material-symbols). The app ships a smaller font with only the icons it uses. | Apache 2.0 |
| Local server | [Express](https://github.com/expressjs/express), [compression](https://github.com/expressjs/compression) | MIT |

## Files and documents

| Used for | Project | License |
|---|---|---|
| Showing and reading PDFs | [PDF.js](https://github.com/mozilla/pdf.js) | Apache 2.0 |
| Fonts for PDFs that don't include their own | Foxit fonts from [PDFium](https://pdfium.googlesource.com/pdfium/), served with PDF.js | BSD 3-Clause |
| | Liberation Sans, served with PDF.js | SIL Open Font License 1.1 |
| Making and editing PDFs | [pdf-lib](https://github.com/Hopding/pdf-lib) | MIT |
| PDF passwords | [qpdf](https://github.com/qpdf/qpdf) | Apache 2.0 |
| | [qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm), which packages it for the browser | ISC |
| Excel and other spreadsheets | [SheetJS Community Edition](https://git.sheetjs.com/SheetJS/sheetjs) | Apache 2.0 |
| Zip files | [fflate](https://github.com/101arrowz/fflate) | MIT |

## Pictures, video and codes

| Used for | Project | License |
|---|---|---|
| iPhone photos (HEIC) | [heic-to](https://github.com/hoppergee/heic-to), which contains [libheif](https://github.com/strukturag/libheif) and [libde265](https://github.com/strukturag/libde265) | LGPL 3.0 |
| Text from images | [Tesseract.js](https://github.com/naptha/tesseract.js) and [its engine](https://github.com/naptha/tesseract.js-core) | Apache 2.0 |
| | [Tesseract language data](https://github.com/tesseract-ocr/tessdata_best): English, Spanish, French, German, Italian, Portuguese, Hindi | Apache 2.0 |
| Reading and writing video and sound | [Mediabunny](https://github.com/Vanilagy/mediabunny) and its MP3 encoder, both unmodified | MPL 2.0 |
| MP3 sound | [LAME](https://lame.sourceforge.io), inside the MP3 encoder | LGPL |
| GIFs | [gifenc](https://github.com/mattdesl/gifenc) | MIT |
| Length of screen recordings | [fix-webm-duration](https://github.com/yusitnikov/fix-webm-duration) | MIT |
| Making QR codes | [node-qrcode](https://github.com/soldair/node-qrcode) | MIT |
| Reading QR codes | [jsQR](https://github.com/cozmo/jsQR) | Apache 2.0 |
| Barcodes | [bwip-js](https://github.com/metafloor/bwip-js), based on [BWIPP](https://github.com/bwipp/postscriptbarcode) | MIT |

## Text, code and data

| Used for | Project | License |
|---|---|---|
| Notepad's editor | [Tiptap](https://github.com/ueberdosis/tiptap) and [ProseMirror](https://prosemirror.net) | MIT |
| Code colours in Notepad | [lowlight](https://github.com/wooorm/lowlight) | MIT |
| | [highlight.js](https://github.com/highlightjs/highlight.js) | BSD 3-Clause |
| Spelling and grammar | [Harper](https://github.com/Automattic/harper) | Apache 2.0 |
| Tidying code | [Prettier](https://github.com/prettier/prettier), [sql-formatter](https://github.com/sql-formatter-org/sql-formatter) | MIT |
| PGP keys and messages | [OpenPGP.js](https://github.com/openpgpjs/openpgpjs), unmodified | LGPL 3.0 or later |
| YAML | [yaml](https://github.com/eemeli/yaml) | ISC |
| Made-up names and addresses | [Faker](https://github.com/faker-js/faker) | MIT |
| Arranging flowcharts | [dagre](https://github.com/dagrejs/dagre) | MIT |
| Browser and device names | [UAParser.js](https://github.com/faisalman/ua-parser-js) 1.x | MIT |

## Machine learning models

| Used for | Model | License |
|---|---|---|
| Notepad: search by meaning, related notes | [Universal Sentence Encoder Lite](https://github.com/tensorflow/tfjs-models/tree/master/universal-sentence-encoder) © Google LLC, in `public/models/use-lite-1/`. Its tokenizer is adapted in `src/app/components/tools/notepad/ml/use-tokenizer.ts`. | Apache 2.0 |
| Notepad: which language code is in | guesslang by Y. Somda, as packaged in [vscode-languagedetection](https://github.com/microsoft/vscode-languagedetection) 1.0.23, in `public/models/guesslang-1.0.23/` | MIT |
| Image Editor: remove background | silueta, a smaller [U²-Net](https://github.com/xuebinqin/U-2-Net), in `public/models/silueta-1/` | Apache 2.0 |
| | Published by [rembg](https://github.com/danielgatis/rembg) | MIT |

They run on [TensorFlow.js](https://github.com/tensorflow/tfjs) (Apache 2.0) and
[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (MIT, © Microsoft).

Notepad's password detector was trained for this app with [brain.js](https://github.com/BrainJS/brain.js) (MIT),
on made-up data. Only the result is included, not brain.js itself.
