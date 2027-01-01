import { MOD } from '../../lib/platform';

/**
 * One tool's page in the guides. The name, category and icon come from lib/tools.ts.
 * Text may use **bold** and `code`; nothing else is turned into markup.
 */
export interface Guide {
  /** The tool's path in lib/tools.ts. */
  path: string;
  /** What the tool is for and when to use it, in one or two sentences. */
  intro: string;
  /**
   * Title, text, and what to point at in the picture: the words on a control (its text, label or
   * placeholder), or a CSS selector starting with `css=`. Leave the third one out when the step
   * isn't on the picture. `npm run docs:pictures` finds the control and saves where its number goes.
   */
  steps: [title: string, text: string, at?: string][];
  /** Settings and features worth knowing: name and what it does. */
  options: [name: string, text: string][];
  /** Keyboard shortcuts: keys (separated by spaces) and what they do. */
  keys?: [keys: string, text: string][];
  /** Questions and answers. */
  faq: [question: string, answer: string][];
  /** Paths of related tools, most useful first. */
  related: string[];
}

export interface Part { text: string; kind: '' | 'b' | 'code' }

/** Split text at **bold** and `code`. Ctrl becomes ⌘ on a Mac. */
export function parts(text: string): Part[] {
  return text.replace(/\bCtrl\b/g, MOD).split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(t =>
    t.startsWith('**') ? { text: t.slice(2, -2), kind: 'b' } : /^`.+`$/.test(t) ? { text: t.slice(1, -1), kind: 'code' } : { text: t, kind: '' });
}
