/// <reference lib="webworker" />
/** Runs the Harper grammar engine off the main thread. Self-hosted; it makes no other requests. */
import { Dialect, LocalLinter, createBinaryModuleFromUrl } from 'harper.js';
import { OFF_RULES } from './check';

let ready: Promise<LocalLinter> | null = null;

function load(): Promise<LocalLinter> {
  return ready ??= (async () => {
    const l = new LocalLinter({ binary: createBinaryModuleFromUrl(new URL('/models/harper-3.2.0/harper_wasm_slim_bg.wasm', self.location.origin).href, 'slim'), dialect: Dialect.British });
    await l.setup();
    await l.setLintConfig({ ...(await l.getLintConfig()), ...Object.fromEntries(OFF_RULES.map(r => [r, false])) });
    return l;
  })();
}

let dialect: keyof typeof Dialect = 'British';
addEventListener('message', async ({ data }: MessageEvent<{ id: number; text: string; dialect: keyof typeof Dialect }>) => {
  try {
    const l = await load();
    if (data.dialect !== dialect) { await l.setDialect(Dialect[data.dialect]); dialect = data.dialect; }
    const lints = await l.lint(data.text, { language: 'plaintext' });
    const out = lints.map(x => {
      const s = x.span();
      return { start: s.start, end: s.end, kind: x.lint_kind(), message: x.message(), text: x.get_problem_text(), fixes: x.suggestions().map(g => ({ kind: g.kind() as number, text: g.get_replacement_text() })) };
    });
    for (const x of lints) x.free();
    postMessage({ id: data.id, lints: out });
  } catch (e) {
    ready = null;
    postMessage({ id: data.id, error: String((e as Error)?.message ?? e) });
  }
});
