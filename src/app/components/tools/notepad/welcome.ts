import type { JSONContent } from '@tiptap/core';
import { Note, blankNote, docToText } from './notes-store';

const p = (...parts: Array<string | JSONContent>): JSONContent => ({
  type: 'paragraph',
  content: parts.map(x => typeof x === 'string' ? { type: 'text', text: x } : x),
});
const b = (text: string): JSONContent => ({ type: 'text', text, marks: [{ type: 'bold' }] });
const li = (...parts: Array<string | JSONContent>): JSONContent => ({ type: 'listItem', content: [p(...parts)] });
const task = (text: string): JSONContent => ({ type: 'taskItem', attrs: { checked: false }, content: [p(text)] });

const SAMPLE_SQL = `SELECT c.full_name, o.ordered_on, o.total
FROM orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.status = 'SHIPPED'
ORDER BY o.ordered_on;`;

/** First-run note, shown once. Deleting it is fine — it doesn't come back. */
export function welcomeNote(): Note {
  const doc: JSONContent = {
    type: 'doc',
    content: [
      p('Notepad keeps your notes in ', b('this browser'), ' and does all of its thinking on this device — nothing is uploaded.'),
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'What it can do' }] },
      {
        type: 'bulletList',
        content: [
          li(b('Code blocks with the language detected'), ' — paste code, or type ``` and start writing. The language comes from guesslang, the model VS Code uses.'),
          li(b('Search by meaning'), ' — notes are found by what they’re about as well as by their words. Exact word matches always come first.'),
          li(b('Paste Guard'), ' — API keys, tokens and passwords are highlighted so you can mask them before they’re stored.'),
          li(b('Related notes and tag ideas'), ' — shown on the right as you write.'),
          li(b('Memory only'), ' — switch a note at the bottom right and it is never written to storage.'),
        ],
      },
      { type: 'codeBlock', attrs: { language: null, auto: true }, content: [{ type: 'text', text: SAMPLE_SQL }] },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Try it' }] },
      {
        type: 'taskList',
        content: [
          task('Paste a curl command or a stack trace into a new note'),
          task('Search for a note in your own words, not its exact wording'),
          task('Write a line like “password: …” with a real-looking value and watch Paste Guard react'),
        ],
      },
      p('Shortcuts: Alt+Shift+N new note · Ctrl+Shift+F search · Markdown-style # , - , [ ] , > and ``` work while typing.'),
    ],
  };
  return blankNote({ title: 'Welcome to Notepad', doc, text: docToText(doc), tags: ['howto'] });
}
