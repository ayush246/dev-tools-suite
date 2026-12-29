import { Injectable, computed, inject, signal } from '@angular/core';
import { MlClient } from './ml/ml-client';
import { Note, NotesStore } from './notes-store';
import { hashValue } from './guard/guard';

/**
 * Similarity cut-offs, calibrated on USE-lite with typical dev notes: unrelated notes sit around
 * 0.3–0.45 (median pair 0.37), genuinely similar ones mostly above 0.5.
 */
const SEARCH_MIN = 0.45;
/** Meaning-only search hits must also be this close to the best one. */
const SEARCH_SPREAD = 0.1;
const SEARCH_MAX_MEANING = 5;
const RELATED_MIN = 0.5;
const BATCH = 8;
const STOP = new Set('the and for with that this from what how who why when where are was were have has had not but you your our can use using into about all any its his her they them then than there these those which while does did doing just also more most some such only very'.split(' '));

/**
 * Built-in tag ideas from clear signals in the text. (Matching tags by meaning was tried and
 * dropped: the small TF.js sentence encoder confuses "meeting" with "api" on short dev notes.)
 */
const RULE_TAGS: Array<[string, RegExp]> = [
  ['meeting', /\b(?:stand-?up|retro(?:spective)?|minutes|agenda|attendees|action items?|sync with|1:1|meeting)\b/i],
  ['bug', /\b(?:bug|exception|stack ?trace|crash(?:es|ed)?|error|fails?|failing|broken|5\d\d errors?|regression)\b/i],
  ['api', /\b(?:api|apis|endpoint|curl|webhook)\b|\b(?:GET|POST|PUT|PATCH|DELETE) +\/|\/v\d+\//i],
  ['deploy', /\b(?:deploy(?:ment)?|release|rollout|pipeline|migration|hotfix)\b/i],
  ['incident', /\b(?:incident|outage|downtime|postmortem|on-?call|sev ?[12]|p[01])\b/i],
  ['idea', /\b(?:idea|ideas|proposal|brainstorm|what if)\b/i],
  ['credentials', /\b(?:password|credentials?|api key|secret|token)\b/i],
];

export function ruleTags(n: Note): string[] {
  const text = `${n.title}\n${n.text}`;
  const out = RULE_TAGS.filter(([, re]) => re.test(text)).map(([t]) => t);
  if (JSON.stringify(n.doc ?? '').includes('"taskList"')) out.push('todo');
  return out;
}

export interface SearchHit { note: Note; score: number; byMeaning: boolean }

/** What a note contributes to its embedding. */
export const embedText = (n: Note) => [n.title, n.tags.join(' '), n.text.slice(0, 1500)].filter(Boolean).join('\n');

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * Sentence-encoder index over the notes: semantic search, related notes, tag suggestions.
 * Vectors are cached in IndexedDB keyed by a hash of the embedded text, so only new or edited
 * notes are re-embedded.
 */
@Injectable()
export class SemanticIndex {
  private ml = inject(MlClient);
  private store = inject(NotesStore);

  private vectors = new Map<string, { hash: string; vec: Float32Array }>();
  private running = false;
  private again = false;
  private started = false;

  /** Bumped whenever vectors change, so computed() consumers re-run. */
  readonly version = signal(0);
  readonly indexing = signal(false);
  readonly status = computed(() => this.ml.status().use);

  /** Load cached vectors and embed whatever is missing. Safe to call often. */
  async sync() {
    if (!this.started) {
      this.started = true;
      for (const v of await this.store.loadVectors()) this.vectors.set(v.id, { hash: v.hash, vec: v.vec });
      this.version.update(v => v + 1);
    }
    if (this.running) { this.again = true; return; }
    this.running = true;
    try {
      do {
        this.again = false;
        const live = this.store.notes();
        const ids = new Set(live.map(n => n.id));
        for (const id of this.vectors.keys()) if (!ids.has(id)) this.vectors.delete(id);
        const stale = live
          .map(n => ({ n, text: embedText(n) }))
          .filter(({ n, text }) => text.trim() && this.vectors.get(n.id)?.hash !== hashValue(text));
        if (!stale.length) break;
        this.indexing.set(true);
        for (let i = 0; i < stale.length; i += BATCH) {
          const chunk = stale.slice(i, i + BATCH);
          const vecs = await this.ml.embed(chunk.map(c => c.text));
          chunk.forEach(({ n, text }, j) => {
            const entry = { hash: hashValue(text), vec: vecs[j] };
            this.vectors.set(n.id, entry);
            this.store.putVector({ id: n.id, ...entry });
          });
          this.version.update(v => v + 1);
        }
      } while (this.again);
    } catch {
      // Status signal carries the error; search falls back to keywords.
    } finally {
      this.running = false;
      this.indexing.set(false);
    }
  }

  has(id: string) {
    this.version();
    return this.vectors.has(id);
  }

  /** Keyword + meaning search. `#tag` terms filter by tag. */
  async search(query: string, notes: Note[], semantic = true): Promise<SearchHit[]> {
    const tagTerms = [...query.matchAll(/#([\w-]+)/g)].map(m => m[1].toLowerCase());
    const words = query.replace(/#[\w-]+/g, ' ').toLowerCase().split(/\s+/).filter(Boolean);
    let pool = notes;
    if (tagTerms.length) pool = pool.filter(n => tagTerms.every(t => n.tags.some(x => x.toLowerCase() === t)));
    if (!words.length) return pool.map(note => ({ note, score: 1, byMeaning: false }));

    // Keyword part: a note matches when at least half of the meaningful words appear in it.
    const terms = words.filter(w => w.length > 2 && !STOP.has(w));
    const need = terms.length ? Math.max(1, Math.ceil(terms.length / 2)) : words.length;
    const kw = new Map<string, number>();
    for (const n of pool) {
      const title = n.title.toLowerCase(), text = n.text.toLowerCase(), tags = n.tags.join(' ').toLowerCase();
      let score = 0, matched = 0;
      for (const w of terms.length ? terms : words) {
        const s = (title.includes(w) ? 3 : 0) + (tags.includes(w) ? 2 : 0) + (text.includes(w) ? 1 : 0);
        if (s) { matched++; score += s; }
      }
      if (matched >= need) kw.set(n.id, matched * 10 + score);
    }

    let sims = new Map<string, number>();
    const q = words.join(' ');
    if (semantic && q.length >= 3 && this.ml.status().use.state !== 'error') {
      try {
        const [qv] = await this.ml.embed([q]);
        sims = new Map(pool.filter(n => this.vectors.has(n.id)).map(n => [n.id, dot(qv, this.vectors.get(n.id)!.vec)]));
      } catch { /* keywords only */ }
    }

    const hits: SearchHit[] = [];
    const meaning: SearchHit[] = [];
    const best = Math.max(0, ...[...sims.entries()].filter(([id]) => !kw.has(id)).map(([, s]) => s));
    for (const note of pool) {
      const k = kw.get(note.id) ?? 0;
      const s = sims.get(note.id) ?? 0;
      if (k) hits.push({ note, score: 10 + k + s, byMeaning: false });
      else if (s >= SEARCH_MIN && s >= best - SEARCH_SPREAD) meaning.push({ note, score: s, byMeaning: true });
    }
    hits.sort((a, b) => b.score - a.score);
    meaning.sort((a, b) => b.score - a.score);
    return [...hits, ...meaning.slice(0, SEARCH_MAX_MEANING)];
  }

  /** Most similar other notes. */
  related(id: string, limit = 4): Array<{ note: Note; score: number }> {
    this.version();
    const me = this.vectors.get(id);
    if (!me) return [];
    return this.store.notes()
      .filter(n => n.id !== id && this.vectors.has(n.id))
      .map(note => ({ note, score: dot(me.vec, this.vectors.get(note.id)!.vec) }))
      .filter(r => r.score >= RELATED_MIN)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /** Tag ideas: built-in tags from clear signals, plus tags used on closely related notes. */
  suggestTags(id: string): string[] {
    const note = this.store.get(id);
    if (!note) return [];
    const have = new Set(note.tags.map(t => t.toLowerCase()));
    const score = new Map<string, number>();
    for (const t of ruleTags(note)) score.set(t, 1);
    for (const r of this.related(id, 6)) {
      for (const t of r.note.tags) score.set(t, (score.get(t) ?? 0) + r.score);
    }
    return [...score.entries()].filter(([t]) => !have.has(t.toLowerCase())).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  }
}
