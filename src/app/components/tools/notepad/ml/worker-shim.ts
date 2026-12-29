/// <reference lib="webworker" />
/**
 * TensorFlow.js 3.21's browser platform evaluates `!window` (setTimeoutCustom, used by graph-model
 * while-loops such as guesslang's), which throws ReferenceError inside a worker. Declaring `window`
 * as undefined makes that check take TF.js's plain setTimeout path; `typeof window` checks are
 * unaffected. Must be imported before @tensorflow/*.
 */
const g = self as unknown as { window?: unknown };
if (!('window' in g)) g.window = undefined;
export {};
