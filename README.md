# DevTools Suite

62 free tools for everyday work: PDFs, images, spreadsheets, JSON, passwords, time and more.
Everything runs in your browser. Nothing you open or type is uploaded.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.jpg">
  <img alt="The home page: a search box, and a tile for every tool, grouped by category" src="docs/home-light.jpg">
</picture>

## What it does

- **Start with what you have.** Paste text or drop a file on the home page, and it suggests the right tool.
- **Find a tool quickly.** Search from any page with Ctrl K (⌘ K on a Mac), browse by category in the side menu, or star your favorites.
- **Light and dark.** It follows your device until you pick a theme yourself.
- **Works on phones** as well as on computers.
- **Private.** Notes, tasks and settings are saved in your own browser. There are no accounts.

## The tools

| Category | Tools |
|---|---|
| **JSON & Data** | JSON Formatter, JSON Diff Checker, JSON to Table, CSV to JSON, URL → JSON, Protobuf Decoder, MongoDB Helper |
| **Encode & Decode** | Base64 Converter, URL Encoder / Decoder, JWT Decoder |
| **Text** | Notepad, Text Compare, Grammar & Spelling Checker, Word Counter & Case Converter, List Cleaner & Matcher, Regex Tester, Code Formatter |
| **Generators** | Fake Data Generator, UUID Generator, Cron Generator, QR Code Generator, Barcode Generator, Color Tools, Random Picker |
| **Test & Debug** | Bug Report Builder, Screen Recorder, HTTP Inspector, Beanstalk Log Viewer, Java Stack Trace Reader |
| **Security** | Password Generator, Hash & HMAC Generator, AWS IAM Policy Explainer, Data Masker, Suspicious Email Checker, Link Checker, QR Code Checker, Attachment Safety Check, Remove Hidden Info, Encrypt a File or Message, Personal Data Finder, Secrets Finder, Certificate Reader |
| **Productivity** | My Tasks, Poster & Post Maker, Chart & Report Maker, Excel Matcher, Review Analyser, Flowchart Maker, My Calendar, Everyday Calculator, Invoice Maker |
| **Time** | Epoch Converter, Focus & Time, Time Zone & Unit Converter |
| **Files & Media** | PDF Editor, PDF Converter, SVG Animator, Image Editor, Image Compressor & Converter, Text from Image (OCR), Excel Viewer & Converter, Video Trimmer & Converter |

## Run it

You need [Node.js](https://nodejs.org). The version is in `.nvmrc`.

```
npm install
npm run dev
```

Then open http://localhost:5173.

| Command | What it does |
|---|---|
| `npm run dev` | Start the app and reload it as you edit |
| `npm test` | Run the unit tests (Vitest) |
| `npm run build` | Build the finished app into `dist/` |
| `npm run serve:prod` | Serve that build on http://localhost:8080 |
| `npm run icons` | Rebuild the icon font after using a new icon (also runs before `dev` and `build`) |

`npm run serve:prod` uses `server.js`, a small Express server. It also sets the security rules that stop
the page from contacting any other website, which `npm run dev` does not.

## Where things are

Built with Angular 22 and Angular Material.

```
src/app/lib/                       Services and helpers with no screen of their own
src/app/lib/tools.ts               The list of tools, and each category's icon and colour
src/app/components/                Home, layout, app bar, side menu and other shared parts
src/app/components/tools/          One folder per tool: .component.ts, .html, .scss, plus its logic in plain .ts files
src/app/components/tools/shared/   Parts used by several tools (file drop, column picker, table reading)
src/styles.scss                    Design tokens and Material theme, light and dark
public/models/                     Machine learning models that run in the browser
scripts/                           Builds the icon font, and trains Notepad's password detector
```

Use these before writing your own:

| Need | Use |
|---|---|
| Copy to the clipboard | `injectCopy()` or `ClipboardService` in `lib/clipboard.service.ts` |
| A short message, with or without Undo | `ToastService` |
| Save a file, show a file size | `saveBlob`, `formatBytes` in `lib/files.ts` |
| Remember something in the browser | `readJson`, `writeJson` in `lib/storage.ts` |
| Numbers and dates | `LOCALE`, `formatNumber`, `formatDay` in `lib/locale.ts`, or the `num` pipe |
| Dropping files anywhere on the page | `<app-drop-zone>` |

## Adding a tool

1. Add it to `TOOLS` in `src/app/lib/tools.ts` (name, path, category, icon, search words).
2. Add its loader to `TOOL_LOADERS` in `src/app/components/tools/tool-loaders.ts`. Don't import tool components
   anywhere else, or they end up in the first download.
3. Start the template with `<app-tool-header tool="/your-path" subtitle="…">`.

A new category also needs an icon and a colour, in the same `tools.ts`.

The look (glass surfaces, colours, spacing) and how to use Material are described in
[guidelines/Material.md](guidelines/Material.md). Check every change in both light and dark.

## Credits

Libraries, models and fonts, with their licenses: [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
