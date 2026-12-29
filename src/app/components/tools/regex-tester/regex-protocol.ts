/** Messages between the regex tester and its worker. */

export interface RunRequest {
  id: number;
  pattern: string;
  flags: string;
  text: string;
  /** Replacement string; omitted when not on the Replace tab. */
  replace?: string;
  /** Lines to test (Tests tab). */
  cases?: string[];
  /** Cases must match the whole line. */
  whole?: boolean;
  maxMatches: number;
}

export interface MatchOut {
  i: number;
  len: number;
  /** [start, end] for each capture group, or null if it didn't take part. */
  g: ([number, number] | null)[];
}

export interface RunResult {
  id: number;
  matches: MatchOut[];
  truncated: boolean;
  replaced?: string;
  replacedCount?: number;
  cases?: boolean[];
  ms: number;
  error?: string;
}
