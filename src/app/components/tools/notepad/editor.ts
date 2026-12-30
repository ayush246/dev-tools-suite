/**
 * TipTap setup for Notepad: rich text + task lists + highlighted code blocks with a language
 * picker, Paste Guard highlighting, and smart paste (code → code block with detected language).
 */
import { Editor, Extension, JSONContent, NodeViewRendererProps } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import { Placeholder } from '@tiptap/extensions';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { common, createLowlight } from 'lowlight';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import powershell from 'highlight.js/lib/languages/powershell';
import { Finding, scan } from './guard/guard';
import { LANGS, langLabel, looksLikeCode, ruleLanguage } from './ml/lang';

const lowlight = createLowlight(common);
lowlight.register({ dockerfile, powershell });

// ── Paste Guard plugin ─────────────────────────────────────────────────────

export interface DocFinding extends Finding { from: number; to: number }

interface GuardState { findings: DocFinding[]; decos: DecorationSet }

export const guardKey = new PluginKey<GuardState>('pasteGuard');

/** Hits per paragraph. Only the paragraph being typed in is a new node, so the rest is not scanned again. */
const scanned = new WeakMap<PmNode, { allow: string; hits: Finding[] }>();

/** Scan every textblock; offsets are mapped back to document positions. */
function scanDoc(doc: PmNode, allow: ReadonlySet<string>): DocFinding[] {
  const out: DocFinding[] = [], key = [...allow].join('\n');
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    let text = '';
    const starts: Array<[number, number]> = []; // [offset in text, doc pos]
    block.forEach((child, offset) => {
      starts.push([text.length, pos + 1 + offset]);
      text += child.isText ? child.text! : '\n';
    });
    let seen = scanned.get(block);
    if (seen?.allow !== key) scanned.set(block, seen = { allow: key, hits: scan(text, allow) });
    for (const f of seen!.hits) {
      const toPos = (o: number) => {
        let i = starts.length - 1;
        while (i > 0 && starts[i][0] > o) i--;
        return starts[i][1] + (o - starts[i][0]);
      };
      out.push({ ...f, from: toPos(f.start), to: toPos(f.end) });
    }
    return false;
  });
  return out;
}

function guardState(doc: PmNode, allow: ReadonlySet<string>): GuardState {
  const findings = scanDoc(doc, allow);
  const decos = DecorationSet.create(doc, findings.map(f =>
    Decoration.inline(f.from, f.to, { class: `pg-hit ${f.severity}`, title: `Paste Guard: ${f.label}` })));
  return { findings, decos };
}

const PasteGuard = Extension.create<{ allow: () => ReadonlySet<string> }>({
  name: 'pasteGuard',
  addOptions: () => ({ allow: () => new Set<string>() }),
  addProseMirrorPlugins() {
    const allow = this.options.allow;
    return [new Plugin<GuardState>({
      key: guardKey,
      state: {
        init: (_, state) => guardState(state.doc, allow()),
        apply: (tr, prev, _old, state) => tr.docChanged || tr.getMeta(guardKey) ? guardState(state.doc, allow()) : prev,
      },
      props: { decorations: state => guardKey.getState(state)?.decos },
    })];
  },
});

// ── Code block with a language header ──────────────────────────────────────

class CodeBlockView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private head: HTMLElement;
  private select: HTMLSelectElement;
  private badge: HTMLElement;

  constructor(private node: PmNode, private view: EditorView, private getPos: () => number | undefined) {
    this.dom = document.createElement('div');
    this.dom.className = 'cb';
    this.head = document.createElement('div');
    this.head.className = 'cb-head';
    this.head.contentEditable = 'false';

    this.select = document.createElement('select');
    this.select.title = 'Language';
    this.select.setAttribute('aria-label', 'Code language');
    for (const l of LANGS) this.select.add(new Option(l.label, l.id));
    this.select.add(new Option('Auto-detect', '__auto'));
    this.select.onchange = () => {
      const pos = this.getPos();
      if (pos == null) return;
      const auto = this.select.value === '__auto';
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...this.node.attrs, language: auto ? this.node.attrs['language'] : this.select.value, auto,
      }).setMeta('langPick', true));
    };

    this.badge = document.createElement('span');
    this.badge.className = 'cb-auto';

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'cb-copy';
    copy.textContent = 'Copy';
    copy.onclick = async () => {
      const ok = await navigator.clipboard.writeText(this.node.textContent).then(() => true, () => false);
      copy.textContent = ok ? 'Copied' : 'Blocked';
      setTimeout(() => (copy.textContent = 'Copy'), 1200);
    };

    this.head.append(this.select, this.badge, copy);
    const pre = document.createElement('pre');
    pre.spellcheck = false;
    this.contentDOM = document.createElement('code');
    pre.append(this.contentDOM);
    this.dom.append(this.head, pre);
    this.render();
  }

  private render() {
    const { language, auto } = this.node.attrs as { language: string | null; auto: boolean };
    this.select.value = language && LANGS.some(l => l.id === language) ? language : 'plaintext';
    const detecting = auto && !language && this.node.textContent.trim().length >= 12;
    this.badge.textContent = auto ? (detecting ? 'detecting…' : language ? 'auto' : '') : '';
    this.badge.title = auto ? `Language detected automatically (${langLabel(language)}). Pick one to fix it.` : '';
    this.contentDOM.className = language ? `hljs language-${language}` : 'hljs';
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  stopEvent(e: Event) { return this.head.contains(e.target as Node); }
  ignoreMutation(m: { target: Node; type: string }) { return m.type !== 'selection' && this.head.contains(m.target); }
}

const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      /** True until the user picks a language — then detection leaves the block alone. */
      auto: {
        default: true,
        parseHTML: el => el.getAttribute('data-auto') !== 'false',
        renderHTML: attrs => ({ 'data-auto': String(attrs['auto']) }),
      },
    };
  },
  addNodeView() {
    return ({ node, view, getPos }: NodeViewRendererProps) => new CodeBlockView(node, view, getPos as () => number | undefined);
  },
}).configure({ lowlight, defaultLanguage: null, enableTabIndentation: true, tabSize: 2 });

// ── Content helpers ────────────────────────────────────────────────────────

/** Plain text → TipTap content: a code block if it looks like code, otherwise paragraphs. */
export function textToContent(text: string): JSONContent[] {
  const t = text.replace(/\r\n/g, '\n');
  if (looksLikeCode(t)) {
    return [{ type: 'codeBlock', attrs: { language: ruleLanguage(t), auto: true }, content: t.trim() ? [{ type: 'text', text: t.replace(/\n+$/, '') }] : [] }];
  }
  return t.split('\n').map(line => line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' });
}

export const docFromText = (text: string): JSONContent => ({ type: 'doc', content: textToContent(text) });

export interface EditorHooks {
  allow: () => ReadonlySet<string>;
  /** Plain text the user pasted (after it's inserted) — Paste Guard checks it. */
  onPaste: (text: string) => void;
}

export function createEditor(el: HTMLElement, content: JSONContent | null, hooks: EditorHooks): Editor {
  return new Editor({
    element: el,
    content: content ?? '',
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
      }),
      TableKit.configure({ table: { resizable: false } }),
      Markdown,
      TaskList,
      TaskItem.configure({ nested: true }),
      CodeBlock,
      Placeholder.configure({
        placeholder: ({ node }) => node.type.name === 'heading' ? 'Heading' : 'Write here — paste code and its language is detected; # for headings, [ ] for a checklist, ``` for code',
        showOnlyCurrent: true,
      }),
      PasteGuard.configure({ allow: hooks.allow }),
    ],
    editorProps: {
      attributes: { class: 'np-doc', spellcheck: 'true' },
      handlePaste(view, event) {
        const data = event.clipboardData;
        const text = data?.getData('text/plain') ?? '';
        queueMicrotask(() => hooks.onPaste(text));
        const { $from } = view.state.selection;
        if (!text || $from.parent.type.name === 'codeBlock') return false;
        // VS Code tells us the language outright.
        let vscodeLang: string | null = null;
        try { vscodeLang = JSON.parse(data?.getData('vscode-editor-data') || 'null')?.mode ?? null; } catch { /* ignore */ }
        const html = data?.getData('text/html') ?? '';
        const fromCodeEditor = !!vscodeLang || /<pre[\s>]/i.test(html);
        if (html && !fromCodeEditor) return false; // rich text from a web page / doc → let TipTap keep the formatting
        if (!fromCodeEditor && !looksLikeCode(text)) return false;
        const code = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
        if (!code) return false; // only line breaks were copied
        const lang = mapVscodeMode(vscodeLang) ?? ruleLanguage(text);
        const node = view.state.schema.nodes['codeBlock'].create(
          { language: lang, auto: !mapVscodeMode(vscodeLang) },
          view.state.schema.text(code),
        );
        view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
        return true;
      },
    },
  });
}

const VSCODE_MODES: Record<string, string> = {
  typescript: 'typescript', typescriptreact: 'typescript', javascript: 'javascript', javascriptreact: 'javascript',
  json: 'json', jsonc: 'json', html: 'xml', xml: 'xml', css: 'css', scss: 'scss', python: 'python', java: 'java',
  csharp: 'csharp', go: 'go', rust: 'rust', sql: 'sql', shellscript: 'bash', yaml: 'yaml', markdown: 'markdown',
  dockerfile: 'dockerfile', php: 'php', ruby: 'ruby', kotlin: 'kotlin', swift: 'swift', c: 'c', cpp: 'cpp',
  powershell: 'powershell', ini: 'ini', diff: 'diff', graphql: 'graphql', makefile: 'makefile',
};
const mapVscodeMode = (m: string | null) => (m && VSCODE_MODES[m]) || null;

const SHORT: Record<string, string> = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', yml: 'yaml', html: 'xml', cs: 'csharp', 'c++': 'cpp', rb: 'ruby', kt: 'kotlin', rs: 'rust', md: 'markdown', docker: 'dockerfile', ps1: 'powershell', text: 'plaintext', txt: 'plaintext' };
/** A language written in Markdown (```js) counts as chosen, so detection leaves it alone. */
export function keepLanguages(editor: Editor): void {
  const tr = editor.state.tr;
  for (const b of autoBlocks(editor)) {
    const name = b.language?.toLowerCase(), language = name && (SHORT[name] ?? name);
    if (language && LANGS.some(l => l.id === language)) tr.setNodeMarkup(b.pos, undefined, { ...tr.doc.nodeAt(b.pos)?.attrs, language, auto: false });
  }
  if (tr.docChanged) editor.view.dispatch(tr);
}

/** Code blocks that still want a detected language: [pos, text]. */
export function autoBlocks(editor: Editor): Array<{ pos: number; text: string; language: string | null }> {
  const out: Array<{ pos: number; text: string; language: string | null }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') {
      if (node.attrs['auto']) out.push({ pos, text: node.textContent, language: node.attrs['language'] });
      return false;
    }
    return true;
  });
  return out;
}

/** Languages of all code blocks in a stored document (for tag suggestions and list badges). */
export function docLanguages(doc: JSONContent | null): string[] {
  const found = new Set<string>();
  const walk = (n: JSONContent) => {
    if (n.type === 'codeBlock' && n.attrs?.['language'] && n.attrs['language'] !== 'plaintext') found.add(n.attrs['language']);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return [...found];
}
