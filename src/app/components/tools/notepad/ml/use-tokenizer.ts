/**
 * @license
 * Copyright 2019 Google LLC. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under the
 * License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND.
 * =============================================================================
 *
 * SentencePiece tokenizer for the Universal Sentence Encoder (lite), ported to TypeScript from
 * @tensorflow-models/universal-sentence-encoder 1.3.3 (src/tokenizer). Vendored rather than
 * installed because that package pins TensorFlow.js 3 as a peer and loads its model from the
 * internet; Notepad loads the same model from /models instead.
 */

/** [piece, score] pairs; index = token id. */
export type Vocabulary = Array<[string, number]>;

type Piece = [string[], number, number];

interface TrieNode {
  children: Record<string, TrieNode>;
  end: boolean;
  word: Piece;
}

const newNode = (prefix: string[]): TrieNode => ({ children: {}, end: false, word: [prefix, 0, 0] });

class Trie {
  private root = newNode([]);

  insert(word: string, score: number, index: number) {
    let node = this.root;
    const symbols = Array.from(word);
    symbols.forEach((ch, i) => {
      node = node.children[ch] ??= newNode(node.word[0].concat(ch));
      if (i === symbols.length - 1) {
        node.end = true;
        node.word[1] = score;
        node.word[2] = index;
      }
    });
  }

  commonPrefixSearch(ss: string[]): Piece[] {
    const out: Piece[] = [];
    let node: TrieNode | undefined = this.root.children[ss[0]];
    for (let i = 0; i < ss.length && node; i++) {
      if (node.end) out.push(node.word);
      node = node.children[ss[i + 1]];
    }
    if (!out.length) out.push([[ss[0]], 0, 0]);
    return out;
  }
}

const SEPARATOR = '\u2581';
const RESERVED = 6;

export class Tokenizer {
  private trie = new Trie();

  constructor(private readonly vocabulary: Vocabulary) {
    for (let i = RESERVED; i < vocabulary.length; i++) this.trie.insert(vocabulary[i][0], vocabulary[i][1], i);
  }

  /** Viterbi segmentation into token ids (port of SentencePiece EncodeAsIds). */
  encode(input: string): number[] {
    const normalized = input.normalize('NFKC');
    const text = normalized.length ? SEPARATOR + normalized.replace(/ /g, SEPARATOR) : normalized;
    const symbols = Array.from(text);
    const nodes: Array<Record<number, Array<{ key: string[]; score: number; index: number }>>> = [];
    const words: number[] = [];
    const best: number[] = [];
    for (let i = 0; i <= symbols.length; i++) { nodes.push({}); words.push(0); best.push(0); }

    for (let i = 0; i < symbols.length; i++) {
      for (const [key, score, index] of this.trie.commonPrefixSearch(symbols.slice(i))) {
        (nodes[i + key.length][i] ??= []).push({ key, score, index });
      }
    }
    for (let end = 0; end <= symbols.length; end++) {
      for (const start in nodes[end]) {
        for (const w of nodes[end][start]) {
          const score = w.score + best[end - w.key.length];
          if (best[end] === 0 || score >= best[end]) { best[end] = score; words[end] = w.index; }
        }
      }
    }
    const results: number[] = [];
    let it = words.length - 1;
    while (it > 0) {
      results.push(words[it]);
      it -= Array.from(this.vocabulary[words[it]][0]).length;
    }
    // Merge consecutive unknowns.
    const merged: number[] = [];
    let prevUnk = false;
    for (const id of results) {
      if (!(prevUnk && id === 0)) merged.push(id);
      prevUnk = id === 0;
    }
    return merged.reverse();
  }
}
