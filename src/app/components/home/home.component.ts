import {
  Component, ChangeDetectionStrategy, ElementRef, HostListener, OnDestroy, AfterViewInit, ViewChild, computed, inject, signal,
} from "@angular/core";
import { Router, NavigationEnd, RouterLink } from "@angular/router";
import { Subscription, filter } from "rxjs";
import { CATEGORIES, CATEGORY_COLOR, CATEGORY_ICON, TOOLS, ToolInfo, searchTools, toolAt } from "../../lib/tools";
import { NavService } from "../../lib/nav.service";
import { DropZoneComponent } from "../tools/shared/drop-zone.component";
import { detect, genericActions, toolsForFile, Detection, FileChoice, Suggestion } from "../../lib/detect";
import { HandoffService } from "../../lib/handoff.service";
import { HomeTab, ToolPrefsService } from "../../lib/tool-prefs.service";
import { NgTemplateOutlet } from "@angular/common";
import { MatRippleModule } from "@angular/material/core";
import { MatButtonModule } from "@angular/material/button";
import { MatIconModule } from "@angular/material/icon";
import { MatTooltipModule } from "@angular/material/tooltip";
import { ToastService } from '../../lib/toast.service';
import { ClipboardService } from '../../lib/clipboard.service';
import { MOD } from '../../lib/platform';

/** Tools that only need opening — they don't take handed-off text. */
const NAV_ONLY = new Set(["/uuid-generator"]);
const TEXT_FILE = /(?:^|\.)(csv|tsv|json|ndjson|jsonl|txt|log|jwt|md|xml|ya?ml|cron|url|env|properties|ini|conf|cfg|toml|sql|sh|js|ts|java|py)$/i;
const MAX_TEXT_FILE = 2 * 1024 * 1024;

function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days < 1) { const h = Math.floor(min / 60); return `${h} ${h === 1 ? "hour" : "hours"} ago`; }
  return days === 1 ? "yesterday" : days < 7 ? `${days} days ago` : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
}

@Component({
    selector: "app-home",
    imports: [RouterLink, MatRippleModule, MatButtonModule, MatIconModule, MatTooltipModule, NgTemplateOutlet, DropZoneComponent],
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './home.component.scss',
    templateUrl: './home.component.html'
})
export class HomeComponent implements AfterViewInit, OnDestroy {
  private router = inject(Router);
  private handoff = inject(HandoffService);
  private readonly toast = inject(ToastService);
  private readonly clipboard = inject(ClipboardService);
  readonly prefs = inject(ToolPrefsService);
  readonly nav = inject(NavService);
  @ViewChild("box") box?: ElementRef<HTMLTextAreaElement>;

  readonly groups = CATEGORIES.map(category => ({ category, icon: CATEGORY_ICON[category], tools: TOOLS.filter(t => t.category === category) }));
  readonly color = CATEGORY_COLOR;
  readonly mod = MOD;

  // ── Tabs ──
  readonly tabs: { id: HomeTab; label: string; icon: string }[] = [
    { id: "all", label: "All tools", icon: "apps" }, { id: "recent", label: "Recently opened", icon: "history" }, { id: "favorites", label: "Favorites", icon: "star" },
  ];
  readonly total = TOOLS.length;
  /** Refreshed each time Home is shown, for "5 min ago". */
  private readonly now = signal(Date.now());
  readonly listed = computed<{ tool: ToolInfo; when: string }[]>(() => this.prefs.tab() === "recent"
    ? this.prefs.recent().map(r => ({ tool: r.tool, when: `Opened ${ago(r.at, this.now())}` }))
    : this.prefs.favorites().map(tool => ({ tool, when: "" })));

  text = "";
  detection: Detection | null = null;
  /** Short single-line input that isn't recognised content → treat as a tool search. */
  searching = false;
  matches: ToolInfo[] = [];
  generic: Suggestion[] = [];
  isCode = false;
  /** Files waiting for the person to pick a tool. */
  dropped: (FileChoice & { files: File[] }) | null = null;

  private detectTimer?: ReturnType<typeof setTimeout>;
  private sub?: Subscription;

  ngAfterViewInit() {
    this.focusBox();
    // Return to Home → ready to paste again.
    this.sub = this.router.events.pipe(filter(e => e instanceof NavigationEnd))
      .subscribe(() => { this.now.set(Date.now()); if (this.active) setTimeout(() => this.focusBox()); });
  }

  ngOnDestroy() {
    this.sub?.unsubscribe();
    clearTimeout(this.detectTimer);
  }

  private get active() { return this.router.url.split(/[?#]/)[0] === "/"; }

  toolFor(path: string) { return toolAt(path); }
  hue(t: ToolInfo) { return CATEGORY_COLOR[t.category]; }

  setTab(t: HomeTab) { this.now.set(Date.now()); this.prefs.setTab(t); }
  onTabKey(e: KeyboardEvent) {
    const i = this.tabs.findIndex(t => t.id === this.prefs.tab()), n = this.tabs.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i + n - 1) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    this.setTab(this.tabs[to].id);
    document.getElementById(`home-tab-${this.tabs[to].id}`)?.focus();
  }
  /** On the Favorites tab the row disappears at once, so offer a way back. */
  star(t: ToolInfo) {
    const before = this.prefs.favorites().map(x => x.path);
    const gone = this.prefs.isFavorite(t.path) && this.prefs.tab() === "favorites" && !this.searching;
    this.prefs.toggleFavorite(t.path);
    if (gone) this.toast.show(`${t.label} removed from favorites`, () => this.prefs.setFavorites(before));
  }

  // ── Smart box ──

  setText(v: string) {
    this.text = v;
    this.dropped = null;
    this.autosize();
    // The Paste/File buttons swap for a Clear button after render, changing the width: measure again.
    requestAnimationFrame(() => this.autosize());
    clearTimeout(this.detectTimer);
    // Big pastes: let the text paint first, then analyse.
    if (v.length > 100_000) this.detectTimer = setTimeout(() => this.analyse(), 120);
    else this.analyse();
  }

  private analyse() {
    const t = this.text.trim();
    this.detection = t ? detect(t) : null;
    this.isCode = !!t && (!!this.detection || t.length > 60 || t.includes("\n"));
    this.searching = !!t && !this.detection && !t.includes("\n") && t.length <= 60;
    this.matches = this.searching ? searchTools(t) : [];
    this.generic = t && !this.detection ? genericActions(t) : [];
  }

  private autosize() {
    const ta = this.box?.nativeElement;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 240) + "px";
  }

  clear() {
    this.setText("");
    if (this.box) { this.box.nativeElement.value = ""; this.autosize(); }
    this.focusBox();
  }

  private focusBox() { this.box?.nativeElement.focus({ preventScroll: true }); }

  onBoxKey(e: KeyboardEvent) {
    if (e.key === "Escape" && this.dropped) { e.preventDefault(); this.dropped = null; return; }
    if (e.key === "Escape" && this.text) { e.preventDefault(); e.stopPropagation(); this.clear(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      if (this.dropped && !this.text) { e.preventDefault(); this.runFile(this.dropped.actions[0]); }
      else if (this.detection) { e.preventDefault(); this.run(this.detection.actions[0]); }
      else if (this.searching && this.matches.length) { e.preventDefault(); this.open(this.matches[0].path); }
      // Otherwise let Enter add a new line (multi-line content).
    } else if (e.key === "ArrowDown" && this.searching && this.matches.length) {
      e.preventDefault();
      (document.querySelector("app-home .tool") as HTMLElement | null)?.focus();
    }
  }

  /** Pasted files (e.g. a screenshot) go straight to the right tool. */
  onBoxPaste(e: ClipboardEvent) {
    const f = e.clipboardData?.files;
    // Excel and Word put a picture of the copied cells next to the text: the text is what people mean.
    if (f?.length && !e.clipboardData?.getData("text")) { e.preventDefault(); void this.takeFiles(f); }
  }

  async pasteClipboard() {
    const t = await this.clipboard.paste(this.box?.nativeElement);
    if (t) this.setBoxText(t);
  }

  private setBoxText(t: string) {
    if (this.box) this.box.nativeElement.value = t;
    this.setText(t);
    this.focusBox();
  }

  // ── Page-wide paste / type-to-search ──

  private static editable(t: EventTarget | null) {
    const el = t as HTMLElement | null;
    return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  @HostListener("window:paste", ["$event"])
  onWindowPaste(e: ClipboardEvent) {
    if (!this.active || HomeComponent.editable(e.target)) return;
    const f = e.clipboardData?.files;
    const t = e.clipboardData?.getData("text") ?? "";
    if (!f?.length && !t) return;
    e.preventDefault();
    if (t) this.setBoxText(t); else void this.takeFiles(f!);
  }

  @HostListener("window:keydown", ["$event"])
  onWindowKey(e: KeyboardEvent) {
    if (!this.active || e.ctrlKey || e.metaKey || e.altKey || HomeComponent.editable(e.target)) return;
    if (e.key === "/") { e.preventDefault(); this.focusBox(); }
    else if (e.key.length === 1 && e.key !== " ") this.focusBox(); // the keystroke lands in the box
  }

  // ── Files ──

  onFileChosen(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...input.files ?? []];
    input.value = "";
    void this.takeFiles(files);
  }

  /** One obvious tool opens straight away; otherwise offer the choices. */
  async takeFiles(list: FileList | File[] | null | undefined) {
    const files = [...list ?? []], f = files[0];
    if (!f) return;
    const name = f.name.toLowerCase();
    const choice = toolsForFile(f.name, f.type);
    const textish = choice.kind === "File" && (f.type.startsWith("text/") || /json|csv|xml|yaml/.test(f.type) || TEXT_FILE.test(name));
    if (textish && f.size <= MAX_TEXT_FILE) return this.setBoxText(await f.text());
    if (textish && /\.(csv|tsv)$/.test(name)) return this.handoff.send({ path: "/csv-to-json", text: await f.text() });
    if (textish && /\.(json|ndjson|jsonl)$/.test(name)) return this.handoff.send({ path: "/json-formatter", text: await f.text() });
    if (this.text) { this.setText(""); if (this.box) this.box.nativeElement.value = ""; }
    this.dropped = { ...choice, files };
    if (choice.actions.length === 1) this.runFile(choice.actions[0]);
    else this.focusBox(); // Enter opens the first choice
  }

  runFile(a: Suggestion) {
    const files = this.dropped?.files;
    this.dropped = null;
    if (files) this.handoff.send({ path: a.path, file: files[0], files, mode: a.mode });
  }

  // ── Actions ──

  run(a: Suggestion) {
    if (NAV_ONLY.has(a.path)) { this.open(a.path); return; }
    this.handoff.send({ path: a.path, text: a.text ?? this.text.trim(), mode: a.mode });
  }

  open(path: string) { this.router.navigateByUrl(path); }

  /** Arrow keys move between tiles; ↑ from the top row returns to the box. */
  onTilesKey(e: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
    const tiles = [...document.querySelectorAll<HTMLElement>("app-home .tool")];
    const i = tiles.indexOf(e.target as HTMLElement);
    if (!step || i < 0) return;
    e.preventDefault();
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { tiles[i + step]?.focus(); return; }
    // The closest tile in the next row that way.
    const from = tiles[i].getBoundingClientRect();
    let best: HTMLElement | undefined, score = Infinity;
    for (const el of tiles) {
      const r = el.getBoundingClientRect(), down = (r.top - from.top) * step;
      const s = down * 10_000 + Math.abs(r.left - from.left);
      if (down > 4 && s < score) { best = el; score = s; }
    }
    if (best) best.focus();
    else if (e.key === "ArrowUp") this.focusBox();
  }
}
