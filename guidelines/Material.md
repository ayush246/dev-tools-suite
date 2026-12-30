# Angular Material conventions (dev-tools-suite)

Every tool uses **Angular Material 22 (M3) components** and **Material Symbols Rounded** icons.
The theme (light and dark, density −2) lives in `src/styles.scss`. Fonts are self-hosted: Inter and
JetBrains Mono from `@fontsource-variable`, and an icon font made by `scripts/icons/build.mjs` that holds only
the icons in use. Nothing is loaded from other websites.

## Design system (global, don't restyle per tool)

`src/styles.scss` holds the design tokens and maps them onto every Material component with
`mat.*-overrides()` plus a few `html .mat-…` rules. The token blocks at the top are the only place for
colour values: `html` is Light, `html[data-theme="dark"]` is Dark. The app follows the device until someone
picks a theme with the button in the app bar, so **check every change in both**.

**Look**: liquid glass, in the manner of iOS. Rounded sheets and capsules of clear glass with a bright rim float over one soft coloured backdrop. The backdrop (`--app-backdrop`) sits behind the whole app
and shows through every panel. One blue for actions, neutral single-colour icons.
The one exception is Home, where each tool is a tile whose icon has the colour of its category (`CATEGORY_COLOR` in `lib/tools.ts`).

| Kind of surface | Use |
|---|---|
| Cards, side panels, headers | `--mat-sys-surface-container*` (see-through, no blur: the backdrop is already smooth, and blur on many cards is slow) and `box-shadow: var(--app-glass-edge)` |
| The top bar capsules, with content passing behind | `--app-bar-bg`, `--app-blur-thin` and the `appLiquid` directive (`lib/liquid.directive.ts`), which bends the picture at the edge. Chromium only; others show the blur. Use it for a few small things, not for cards |
| The raised part of a control: chosen segment or tab | `background: var(--app-thumb); box-shadow: var(--app-thumb-shadow)` |
| Anything floating over content: menus, pop-ups, dialogs | `background: var(--app-float-bg); backdrop-filter: var(--app-blur); box-shadow: var(--app-panel-shadow)` |
| The shade behind a dialog | `background: var(--app-scrim)` |
| Sticky headers, line numbers, field labels, form fields | `--app-solid` or `--app-solid-raised`, never see-through: content would show behind the text |

Text must keep a contrast of 4.5 on the strongest part of the backdrop. "Less transparency" in the device settings makes everything solid.

**Frame** (`components/layout`): three capsules on top (`app-bar`, `--app-bar-*` colours), the navigation tree as a floating sheet on
the left (`side-nav`, 1200px and wider; below that it slides over the tool), tool search on Ctrl/⌘ K. Each tool sits on a
glass sheet (`.pane`) and starts with `<app-tool-header>`. Home has no sheet and scrolls under the bar.

**Rules**
- Width rules in tools use `@container (max-width: …)`, not `@media`: the navigation takes some of the window, and each pane is a container.
- Colours: `var(--app-*)` / `var(--mat-sys-*)` only. Hex is fine only for content: paper, camera, drawings, exports.
- The accent (blue) marks something you can act on or have chosen. One filled button per area.
- Coloured **text and icons** use the ink tokens, which stay readable in both themes: `--app-accent-ink`,
  `--app-green-ink`, `--app-warn-ink`, `--app-blue-ink`. Fills and borders use the plain token
  (`--app-accent`, `--app-green`, `--app-warn`, `--app-blue`).
- `--app-data-*` only tell kinds of data apart, such as code, calendar categories or tool categories on Home.
- Text: `--app-font`, sizes 10/12/14/16/20/24/32/40, weights 400 and 500, 600 for headings, 700 for key figures. `--app-mono` for code only.
  Sentence case, never all capitals. Reading text of several lines: 14/20 or 12/16.
- Spacing: 0 1 2 4 6 8 12 16 24 32 40 48 56 64 72 80. Corners: `--app-r-xs` (8) for tags and keys, `--app-r-sm` (12) for fields and rows, `--app-r-md` (20) for cards and menus, `--app-r-lg` (28) for dialogs and sheets, 999px for buttons, segments and round things. Cards have 16px padding.
- Cards and popups have a `1px solid var(--app-glass-line)` border. `--mat-sys-outline-variant` is for lines inside them.
- Cards in a scrolling column need `flex-shrink: 0`, or a small window cuts them off.
- Phones: side-by-side boxes go under each other below 760px. Centre a scrolling column with `safe center`, or its top is cut off.
- Native inputs: `<label class="f fl"><span>Name</span><input class="in"></label>` from `shared/_tool.scss` (floating label).
- Wording: write for anyone, not for one company or trade. Examples use a made-up shop (orders, customers, `ORD-24017`).

**Components**
- `ChangeDetectionStrategy.OnPush` with signals for new components. `Eager` marks older ones that still keep plain fields.

| Component | Look |
|---|---|
| `matButton="filled"` | Primary: accent fill with a gloss, white label. 32px capsule, 14px/500 |
| `matButton="outlined"` | Secondary: clear glass with a rim |
| `matButton` (text) | Quiet: no stroke |
| `matButton="tonal"` | "On / open" state: soft accent fill |
| `matIconButton` | 32px, round, grey 20px icon |
| `mat-button-toggle-group` | Inset segmented control: one capsule track, no dividers, 12px labels, selected = raised glass |
| `mat-form-field` outline | 32px, 12px corners, 10px floating label, accent stroke when focused |
| `mat-select` / `mat-menu` panels | 20px corners, frosted, rounded rows; selected option is tinted |
| `mat-chip*` | capsules, 12px; selected = soft accent fill |
| tabs | capsules, the active one is raised glass |
| checkbox / slide toggle / slider | grey off, accent on; 38×22 switch and 4px slider, both with a white knob |

`.dense` around a toolbar or popover → 28px buttons/inputs, 22px toggle segments, 12px labels.
To recolour one button (danger, "copied"), set its `--mat-button-*` tokens on a class in the component.

## Icons

```html
<mat-icon>content_copy</mat-icon>                     <!-- 24px default -->
<mat-icon class="ic-16">search</mat-icon>             <!-- sizes: ic-12 14 16 18 20 22 24 28 32 40 48 -->
<mat-icon class="ic-20" style="color: var(--mat-sys-primary)">regular_expression</mat-icon>
<mat-icon>{{ copied ? 'check' : 'content_copy' }}</mat-icon>   <!-- dynamic -->
```

- Import `MatIconModule`. Inside Material buttons don't add a size class: the button sizes it.
- Write icon names out in full in the source (`'expand_more'`, not `'expand_' + x`), so the icon font script can find them.
- Decorative icons next to text need nothing else. Icon-only buttons need `aria-label` and `matTooltip`.

Names must exist in `node_modules/@material-symbols/font-400/index.d.ts`. Run `npm run icons` after adding one while the dev server is running.

## Components

| Hand-built thing | Material |
|---|---|
| Primary action (Save, Download, Generate, Run) | `<button matButton="filled">` |
| Secondary action with weight | `matButton="tonal"` |
| Neutral button with a visible edge (`--app-btn-*`) | `matButton="outlined"` |
| Quiet text button / link-like action | `matButton` (text) |
| Icon-only button | `<button matIconButton matTooltip="Copy" aria-label="Copy"><mat-icon>content_copy</mat-icon></button>` |
| Segmented toggle (Encode/Decode, JSON/Table, view switches) | `<mat-button-toggle-group [value]="v" (change)="set($event.value)" hideSingleSelectionIndicator>` + `<mat-button-toggle value="a">` |
| Tabs that switch the content of a card | `<nav mat-tab-nav-bar [tabPanel]="p">` + `<a mat-tab-link [active]="tab === 'x'" (click)="…">`, content in `<mat-tab-nav-panel #p>` |
| Checkbox | `<mat-checkbox [checked]="x" (change)="x = $event.checked">Label</mat-checkbox>` |
| On/off switch | `<mat-slide-toggle [checked]="x" (change)="set($event.checked)">Label</mat-slide-toggle>` |
| Single-line input, small textarea | `<mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>…</mat-label><input matInput [value]="v" (input)="…"></mat-form-field>` |
| `<select>` | `<mat-form-field …><mat-select [value]="v" (selectionChange)="set($event.value)"><mat-option value="a">A</mat-option></mat-select></mat-form-field>` |
| Range input | `<mat-slider min="1" max="10" step="1" discrete><input matSliderThumb [value]="v" (valueChange)="set($event)"></mat-slider>` |
| Menu of actions (⋯, Copy as…, Export…) | `<button matIconButton [matMenuTriggerFor]="m">` + `<mat-menu #m><button mat-menu-item (click)="…"><mat-icon>…</mat-icon>Label</button></mat-menu>` |
| Selectable chips / filter chips | `mat-chip-listbox` + `mat-chip-option` (or `mat-chip-set` + `mat-chip` for display only) |
| Progress / spinners | `mat-progress-bar`, `mat-progress-spinner` |
| `title` tooltips on buttons | `matTooltip` |
| Divider lines between toolbar groups | `<mat-divider vertical>` |

Inside `.dense` (global class in `styles.scss`) controls get density −4, for crowded toolbars and popovers.

Stay hand-built: full-pane code/text editors, virtualised lists and grids, canvases, hex views, trees,
highlight overlays, drag-and-drop zones, and popover **panels that hold forms** (options panels). Put
Material controls inside those panels. Use `mat-menu` only for lists of actions.

Event shapes: toggle group `(change)` → `$event.value`; checkbox and slide toggle `(change)` → `$event.checked`;
select `(selectionChange)` → `$event.value`; slider thumb `(valueChange)` → number. A disabled button that
still needs a tooltip gets `disabledInteractive`.

Import the modules each standalone component uses: `MatButtonModule, MatIconModule, MatTooltipModule,
MatMenuModule, MatButtonToggleModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatCheckboxModule,
MatSlideToggleModule, MatSliderModule, MatTabsModule, MatChipsModule, MatDividerModule, MatProgressBarModule`.

Delete CSS rules that no longer match anything (component styles have a 12 kB budget). Don't restyle
Material internals with `::ng-deep`; theme tokens (`--mat-sys-*`) already match the app. Small layout
rules on the host element (margins, `flex-shrink`) are fine.
