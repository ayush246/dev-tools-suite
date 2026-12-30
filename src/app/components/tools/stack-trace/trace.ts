/**
 * Java stack trace parsing — pure, no Angular.
 *
 * Finds every trace in a pasted chunk (plain traces, Spring Boot / Logback log output,
 * `Exception in thread "main" …`), splits each into its exception chain
 * (top → Caused by → … plus Suppressed), and classifies frames as your code or framework.
 */

export type ExKind = 'top' | 'cause' | 'suppressed';
export type FrameKind = 'app' | 'framework' | 'lib';

export interface Frame {
  raw: string;
  /** Fully-qualified class, e.g. com.example.order.OrderService (or with $Inner / $$Proxy). */
  cls: string;
  method: string;
  file?: string;
  line?: number;
  /** Native Method / Unknown Source / <generated>. */
  where?: string;
  module?: string;
  jar?: string;
}

export interface Ex {
  kind: ExKind;
  cls: string;
  message: string;
  frames: Frame[];
  /** "... 85 more" — frames shared with the exception above, left out by Java. */
  more: number;
  indent: number;
}

export interface Trace {
  /** 0-based line where the trace starts in the input. */
  line: number;
  /** The log line just before the trace (timestamp, level, logger…), if any. */
  context?: string;
  chain: Ex[];
  raw: string;
}

// ── Parsing ────────────────────────────────────────────────────────────────

const FRAME = /^\s*at\s+([\w$./<>@-]+?)\(([^()]*)\)\s*(?:~?\[([^\]]*)\])?\s*$/;
const MORE = /^\s*\.\.\.\s*(\d+)\s+(?:more|common frames omitted)\s*$/;
// Exception class: a dotted name whose last part starts with a capital letter.
const EX_CLASS = '((?:[a-zA-Z_$][\\w$]*\\.)+[A-Z][\\w$]*)';
const HEADER = new RegExp(`^(\\s*)(?:(Caused by|Suppressed|Wrapped by):\\s*)?(?:Exception in thread "[^"]*"\\s+)?${EX_CLASS}(?::\\s?(.*))?$`);
// Log lines that end with the exception, e.g. "… ERROR … : Boom java.lang.IllegalStateException: x" are rare; the
// common Spring form puts the exception on its own line, which HEADER handles.

export function parseFrame(line: string): Frame | null {
  const m = FRAME.exec(line);
  if (!m) return null;
  let full = m[1];
  let module: string | undefined;
  const slash = full.lastIndexOf('/');
  if (slash >= 0) { module = full.slice(0, slash); full = full.slice(slash + 1); }
  const dot = full.lastIndexOf('.');
  const cls = dot > 0 ? full.slice(0, dot) : full;
  const method = dot > 0 ? full.slice(dot + 1) : '';
  const loc = m[2].trim();
  const fm = /^(.+?):(\d+)$/.exec(loc);
  const frame: Frame = { raw: line.trim(), cls, method };
  if (fm) { frame.file = fm[1]; frame.line = +fm[2]; }
  else if (/\.(java|kt|scala|groovy)$/.test(loc)) frame.file = loc;
  else if (loc) frame.where = loc;
  if (module) frame.module = module;
  if (m[3]) frame.jar = m[3];
  return frame;
}

function parseHeader(line: string): { indent: number; kind: ExKind; cls: string; message: string } | null {
  if (line.length > 4000) return null;
  const m = HEADER.exec(line.replace(/\s+$/, ''));
  if (!m) return null;
  const kind: ExKind = m[2] === 'Suppressed' ? 'suppressed' : m[2] ? 'cause' : 'top';
  return { indent: m[1].replace(/\t/g, '    ').length, kind, cls: m[3], message: (m[4] ?? '').trim() };
}

/** Index of the next line that is a frame or a "Caused by", skipping message continuation lines. */
function frameFollows(lines: string[], i: number): boolean {
  for (let j = i + 1; j < Math.min(lines.length, i + 30); j++) {
    const l = lines[j];
    if (FRAME.test(l)) return true;
    if (/^\s*(Caused by|Suppressed):/.test(l)) return true;
    if (MORE.test(l)) return true;
    if (!l.trim()) continue;
    // Message continuation lines (Jackson " at [Source: …]", SQL text…) are allowed; log lines stop the search.
    if (/^\d{4}-\d{2}-\d{2}[ T]\d/.test(l) || /^\[\w/.test(l)) return false;
  }
  return false;
}

export function parseTraces(text: string): Trace[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const traces: Trace[] = [];
  let cur: Trace | null = null;
  let ex: Ex | null = null;
  let topIndent = 0;
  let inMessage = false;
  let start = 0;

  const close = (end: number) => {
    if (cur) {
      cur.raw = lines.slice(start, end).join('\n').replace(/\s+$/, '');
      if (cur.chain.some(e => e.frames.length || e.more)) traces.push(cur);
    }
    cur = null; ex = null; inMessage = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const frame = parseFrame(l);
    if (frame && ex) { ex.frames.push(frame); inMessage = false; continue; }
    const more = MORE.exec(l);
    if (more && ex) { ex.more = +more[1]; inMessage = false; continue; }

    const h = parseHeader(l);
    if (h && (h.kind !== 'top' || frameFollows(lines, i))) {
      if (h.kind === 'top' || !cur) {
        close(i);
        start = i;
        let context: string | undefined;
        for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
          if (lines[j].trim()) { context = lines[j].trim().slice(0, 400); break; }
        }
        cur = { line: i, context, chain: [], raw: '' };
        topIndent = h.indent;
      }
      ex = { kind: h.kind === 'top' && cur!.chain.length ? 'cause' : h.kind, cls: h.cls, message: h.message, frames: [], more: 0, indent: h.indent };
      // A "Caused by" nested under a Suppressed block belongs to that suppressed exception.
      if (ex.kind === 'cause' && h.indent > topIndent) ex.kind = 'suppressed';
      cur!.chain.push(ex);
      inMessage = true;
      continue;
    }

    if (cur && ex) {
      // Multi-line messages: text right after the header, before the first frame.
      if (inMessage && !ex.frames.length && l.trim() && !/^\d{4}-\d{2}-\d{2}[ T]\d/.test(l)) {
        ex.message += (ex.message ? '\n' : '') + l.trim();
        continue;
      }
      if (!l.trim() && i + 1 < lines.length && (FRAME.test(lines[i + 1]) || /^\s*Caused by:/.test(lines[i + 1]))) continue;
      close(i);
    }
  }
  close(lines.length);
  return traces;
}

// ── Classification ────────────────────────────────────────────────────────

/** Package prefixes treated as framework / platform, with a friendly name for the fold label. */
const FRAMEWORKS: Array<[RegExp, string]> = [
  [/^(java|javax|jakarta|jdk|sun|com\.sun)\./, 'Java'],
  [/^org\.springframework\.security\./, 'Spring Security'],
  [/^org\.springframework\.data\.mongodb\./, 'Spring Data Mongo'],
  [/^org\.springframework\./, 'Spring'],
  [/^org\.apache\.(catalina|coyote|tomcat)\./, 'Tomcat'],
  [/^org\.apache\./, 'Apache'],
  [/^io\.netty\./, 'Netty'],
  [/^reactor\./, 'Reactor'],
  [/^io\.undertow\./, 'Undertow'],
  [/^org\.eclipse\.jetty\./, 'Jetty'],
  [/^com\.fasterxml\./, 'Jackson'],
  [/^com\.google\./, 'Google'],
  [/^org\.hibernate\./, 'Hibernate'],
  [/^com\.mongodb\.|^org\.bson\./, 'MongoDB driver'],
  [/^com\.zaxxer\.hikari\./, 'HikariCP'],
  [/^(com\.mysql|org\.postgresql|com\.microsoft\.sqlserver|oracle\.jdbc|org\.mariadb)\./, 'JDBC driver'],
  [/^(okhttp3|okio|retrofit2)\./, 'OkHttp'],
  [/^feign\./, 'Feign'],
  [/^(software\.amazon\.awssdk|com\.amazonaws)\./, 'AWS SDK'],
  [/^(io\.micrometer|io\.opentelemetry|brave|zipkin2)\./, 'Tracing'],
  [/^(ch\.qos\.logback|org\.slf4j)\./, 'Logging'],
  [/^(lombok|net\.bytebuddy|org\.aspectj|kotlin|kotlinx|scala|groovy|org\.codehaus\.groovy)\./, 'Runtime'],
  [/^(org\.junit|junit|org\.mockito|org\.testng|io\.restassured)\./, 'Test framework'],
  [/^(io\.grpc|io\.github\.resilience4j|org\.quartz|org\.thymeleaf|org\.yaml|org\.json)\./, 'Library'],
];

const GENERATED = /\$\$(EnhancerBySpringCGLIB|SpringCGLIB|FastClassBySpringCGLIB|Lambda|Proxy)|^jdk\.proxy\d|^com\.sun\.proxy\.|\$Proxy\d+$|^jdk\.internal\./;

export function frameworkName(cls: string): string | null {
  for (const [re, name] of FRAMEWORKS) if (re.test(cls)) return name;
  if (GENERATED.test(cls)) return 'Generated proxy';
  return null;
}

export function frameKind(f: Frame, pkg: string): FrameKind {
  const p = pkg.trim().replace(/\.$/, '');
  if (p && (f.cls === p || f.cls.startsWith(p + '.')) && !GENERATED.test(f.cls)) return 'app';
  if (frameworkName(f.cls)) return 'framework';
  return p ? 'lib' : 'app';
}

/** Most common package root (two parts, three for com.company-style roots that are shared) among non-framework frames. */
export function guessPackage(traces: Trace[]): string {
  const counts = new Map<string, number>();
  for (const t of traces) for (const e of t.chain) for (const f of e.frames) {
    if (frameworkName(f.cls)) continue;
    const parts = f.cls.split('.');
    if (parts.length < 3) continue;
    const root = parts.slice(0, 2).join('.');
    counts.set(root, (counts.get(root) ?? 0) + 1);
  }
  let best = '', n = 0;
  for (const [k, v] of counts) if (v > n) { best = k; n = v; }
  return best;
}

// ── Reading a trace ────────────────────────────────────────────────────────

export const simpleName = (cls: string) => cls.slice(cls.lastIndexOf('.') + 1);
export const pkgOf = (cls: string) => cls.slice(0, Math.max(0, cls.lastIndexOf('.')));

/** The deepest "Caused by" of the main chain — what actually went wrong. */
export function rootCause(t: Trace): Ex {
  const main = t.chain.filter(e => e.kind !== 'suppressed');
  return main[main.length - 1] ?? t.chain[0];
}

/** Where your code was involved: first app frame of the root cause, else of the exceptions above it. */
export function yourFrame(t: Trace, pkg: string): Frame | null {
  const main = t.chain.filter(e => e.kind !== 'suppressed');
  for (let i = main.length - 1; i >= 0; i--) {
    const f = main[i].frames.find(x => frameKind(x, pkg) === 'app');
    if (f) return f;
  }
  return null;
}

export function frameLabel(f: Frame): string {
  const loc = f.file ? `${f.file}${f.line != null ? ':' + f.line : ''}` : f.where ?? '';
  return `${simpleName(f.cls)}.${f.method}(${loc})`;
}

/** Same root cause + same place in your code = same problem. */
export function signature(t: Trace, pkg: string): string {
  const r = rootCause(t);
  const f = yourFrame(t, pkg) ?? r.frames[0];
  return `${t.chain[0].cls}|${r.cls}|${f ? `${f.cls}.${f.method}:${f.line ?? ''}` : ''}`;
}

// ── Display segments: folds + recursion ────────────────────────────────────

export type Seg =
  | { type: 'frame'; frame: Frame; kind: FrameKind; index: number }
  | { type: 'fold'; frames: Frame[]; names: string[]; start: number }
  | { type: 'repeat'; frames: Frame[]; times: number; start: number };

const sameFrame = (a: Frame, b: Frame) => a.raw === b.raw;

/** Collapse runs of N identical blocks (recursion), period 1–12, repeated 3+ times. */
function findRepeat(frames: Frame[], i: number): { period: number; times: number } | null {
  for (let p = 1; p <= 12 && i + p * 3 <= frames.length; p++) {
    let times = 1;
    while (i + p * (times + 1) <= frames.length) {
      let ok = true;
      for (let k = 0; k < p; k++) if (!sameFrame(frames[i + k], frames[i + p * times + k])) { ok = false; break; }
      if (!ok) break;
      times++;
    }
    if (times >= 3) return { period: p, times };
  }
  return null;
}

export function segments(frames: Frame[], pkg: string): Seg[] {
  const out: Seg[] = [];
  let i = 0;
  while (i < frames.length) {
    const rep = findRepeat(frames, i);
    if (rep) {
      out.push({ type: 'repeat', frames: frames.slice(i, i + rep.period), times: rep.times, start: i });
      i += rep.period * rep.times;
      continue;
    }
    const kind = frameKind(frames[i], pkg);
    if (kind === 'app') { out.push({ type: 'frame', frame: frames[i], kind, index: i }); i++; continue; }
    // Fold a run of framework/library frames, but always show the very first frame (where it was thrown).
    if (i === 0) { out.push({ type: 'frame', frame: frames[i], kind, index: i }); i++; continue; }
    const startI = i;
    const run: Frame[] = [];
    while (i < frames.length && frameKind(frames[i], pkg) !== 'app' && !findRepeat(frames, i)) run.push(frames[i++]);
    if (run.length === 1) out.push({ type: 'frame', frame: run[0], kind: frameKind(run[0], pkg), index: startI });
    else {
      const names = [...new Set(run.map(f => frameworkName(f.cls) ?? pkgOf(f.cls).split('.').slice(0, 2).join('.')))];
      out.push({ type: 'fold', frames: run, names, start: startI });
    }
  }
  return out;
}

// ── Plain-language hints ───────────────────────────────────────────────────

export interface Hint { title: string; text: string; check: string[] }

const HINTS: Array<{ re: RegExp; hint: (msg: string) => Hint }> = [
  { re: /NullPointerException$/, hint: msg => {
    const m = /because (the return value of )?"([^"]+)" is null/.exec(msg);
    const what = m ? (m[1] ? `the result of ${m[2]}` : m[2]) : null;
    return { title: 'Something was null when the code used it',
      text: what ? `“${what}” was null at this point.` : 'A variable, field or method result was null and the code called a method on it or read a field from it.',
      check: ['Look at the first line of your code below — that is where the null was used.', 'Was a value missing from the request, the database or a config property?', 'Optional / null checks, or a default value, may be needed.'] };
  } },
  { re: /ClassCastException$/, hint: msg => ({ title: 'An object was treated as the wrong type',
    text: msg ? `Java said: ${msg}.` : 'The code cast a value to a type it is not.',
    check: ['Often a Map/JSON value read as the wrong type (e.g. Integer vs Long, Document vs Map).', 'Check generic collections filled from JSON or Mongo documents.'] }) },
  { re: /NumberFormatException$/, hint: msg => { const m = /For input string: "([^"]*)"/.exec(msg);
    return { title: 'Text could not be turned into a number',
      text: m ? `The text was “${m[1]}”.` : 'Integer.parseInt / Long.valueOf / new BigDecimal got text that is not a number.',
      check: ['Empty strings, spaces, commas (1,200) or decimals in an int field are typical causes.', 'Validate or trim the input before parsing.'] }; } },
  { re: /DateTimeParseException$/, hint: msg => ({ title: 'A date or time could not be parsed', text: msg || 'The text did not match the expected date pattern.',
    check: ['Compare the input with the DateTimeFormatter pattern (e.g. yyyy-MM-dd vs dd/MM/yyyy).', 'Missing time zone or offset is a common cause.'] }) },
  { re: /IllegalArgumentException$/, hint: msg => ({ title: 'A method was given a value it does not accept', text: msg || 'A caller passed an invalid argument.',
    check: ['The message usually names the bad value.', 'Check the request data or the value computed just before the call.'] }) },
  { re: /IllegalStateException$/, hint: msg => ({ title: 'Something was used at the wrong time or in the wrong state', text: msg || 'An object was not ready for this call.',
    check: ['Read the message — it usually explains what state was expected.', 'Common: response already committed, stream already used, bean not initialised.'] }) },
  { re: /ConcurrentModificationException$/, hint: () => ({ title: 'A collection changed while it was being looped over', text: 'Items were added or removed from a List/Map inside a for-each loop over it, or from another thread.',
    check: ['Use iterator.remove() or removeIf(), or collect changes and apply after the loop.', 'If threads share it, use a concurrent collection.'] }) },
  { re: /NoSuchElementException$/, hint: msg => ({ title: 'Asked for an item that was not there', text: msg || 'Optional.get(), iterator.next() or a find returned nothing.',
    check: ['"No value present" means Optional.get() on an empty Optional — use orElseThrow with a clear message, or handle not-found.'] }) },
  { re: /(IndexOutOfBounds|ArrayIndexOutOfBounds|StringIndexOutOfBounds)Exception$/, hint: msg => ({ title: 'An index was outside the list, array or string', text: msg || 'The code read position N but there were fewer items.',
    check: ['Empty lists and off-by-one loops are the usual causes.'] }) },
  { re: /UnsupportedOperationException$/, hint: () => ({ title: 'This operation is not allowed on this object', text: 'Often an immutable list or map (List.of, Collections.unmodifiableList, Arrays.asList) being changed.',
    check: ['Copy into a new ArrayList / HashMap before changing it.'] }) },
  { re: /OutOfMemoryError$/, hint: msg => ({ title: 'The JVM ran out of memory', text: msg || 'The heap (or metaspace / direct memory) was full.',
    check: ['Loading too much at once (whole collection, big file, unbounded query)?', 'Check heap size (-Xmx) and container memory limits; take a heap dump if it repeats.'] }) },
  { re: /StackOverflowError$/, hint: () => ({ title: 'Endless recursion', text: 'A method kept calling itself (directly or in a loop of calls) until the stack ran out.',
    check: ['Look at the repeated frames below.', 'Common: toString/equals/hashCode or JSON serialisation of objects that point to each other (bidirectional relations).'] }) },
  { re: /(DuplicateKeyException|MongoWriteException|MongoBulkWriteException)$/, hint: msg => { const m = /E11000[^{]*index: (\S+)[^{]*dup key: (\{[^}]*\})/.exec(msg);
    return /E11000/.test(msg)
      ? { title: 'Duplicate key in MongoDB', text: m ? `A document with ${m[2]} already exists (unique index ${m[1]}).` : 'A document with the same unique key already exists.',
          check: ['Is the same request being sent twice (retry, double click)?', 'Use upsert / check-then-insert, or make the operation idempotent.'] }
      : { title: 'MongoDB rejected the write', text: msg, check: ['Read the error code and message from the server.', 'Validation rules, document size (16 MB) and unique indexes are common causes.'] }; } },
  { re: /MongoTimeoutException$/, hint: () => ({ title: 'Could not reach MongoDB in time', text: 'The driver timed out waiting for a usable server.',
    check: ['Is the cluster up and the connection string (host, replica set, TLS) right?', 'Network: security group, VPC peering, IP allow-list (Atlas).', 'Credentials / authSource wrong can also look like this.'] }) },
  { re: /(MongoSocket\w*|MongoSecurity|MongoCommand|MongoQuery|Mongo\w*)Exception$/, hint: msg => ({ title: 'MongoDB error', text: msg || 'The MongoDB driver reported an error.',
    check: ['The message usually contains the server error code and reason.'] }) },
  { re: /UnrecognizedPropertyException$/, hint: msg => { const m = /Unrecognized field "([^"]+)" \(class ([\w.$]+)\)/.exec(msg);
    return { title: 'JSON has a field the Java class does not know', text: m ? `Field “${m[1]}” is not in ${simpleName(m[2])}.` : 'The JSON contained a property with no matching field.',
      check: ['Add the field, rename it with @JsonProperty, or ignore unknown fields (@JsonIgnoreProperties(ignoreUnknown = true)).'] }; } },
  { re: /InvalidFormatException$/, hint: msg => { const m = /from String "([^"]*)"/.exec(msg) ?? /value "?([^"\s]*)"?/.exec(msg);
    return { title: 'A JSON value has the wrong format for its Java type', text: m ? `The value was “${m[1]}”.` : msg,
      check: ['Typical: text in a number field, an unknown enum value, or a date in a different format.'] }; } },
  { re: /MismatchedInputException$/, hint: msg => ({ title: 'JSON shape does not match the Java type', text: msg.split('\n')[0] || 'e.g. an object where a list was expected, or an empty body.',
    check: ['Compare the request body with the DTO: list vs object, missing body, wrong nesting.'] }) },
  { re: /(JsonParseException|JsonEOFException)$/, hint: msg => ({ title: 'The text is not valid JSON', text: msg.split('\n')[0] || 'The JSON parser hit invalid syntax.',
    check: ['Trailing commas, single quotes, unescaped characters or a cut-off body.', 'The message gives line and column.'] }) },
  { re: /InvalidDefinitionException$/, hint: msg => ({ title: 'Jackson cannot build or write this class', text: msg.split('\n')[0],
    check: ['Missing no-args constructor or setters, no serializer for a type (e.g. Java 8 dates need jackson-datatype-jsr310), or a lazy proxy.'] }) },
  { re: /HttpMessageNotReadableException$/, hint: msg => ({ title: 'The request body could not be read', text: msg.split(';')[0],
    check: ['The JSON sent by the client did not match the endpoint’s DTO — see the Caused by below.'] }) },
  { re: /MethodArgumentNotValidException$/, hint: () => ({ title: 'Request failed validation', text: 'A @Valid DTO broke a rule (@NotNull, @Size, @Pattern…).',
    check: ['The message lists each field and rule — return it to the client as a 400.'] }) },
  { re: /(UnsatisfiedDependencyException|NoSuchBeanDefinitionException)$/, hint: msg => { const m = /No qualifying bean of type '([^']+)'/.exec(msg);
    return { title: 'Spring could not find a bean to inject', text: m ? `Nothing provides ${m[1]}.` : 'A required bean is missing.',
      check: ['Is the class annotated (@Service, @Component, @Repository) and inside a scanned package?', 'Missing @Configuration / @Bean, a profile not active, or a conditional bean switched off.'] }; } },
  { re: /BeanCurrentlyInCreationException$/, hint: () => ({ title: 'Circular dependency between beans', text: 'Two or more beans need each other in their constructors.',
    check: ['Break the cycle: move shared logic to a third bean, or inject lazily (@Lazy).'] }) },
  { re: /(BeanCreationException|BeanInstantiationException|ApplicationContextException)$/, hint: () => ({ title: 'The application could not start a bean', text: 'Spring failed while creating a bean — the real reason is in the Caused by below.',
    check: ['Read the deepest Caused by: missing property, bad URL, DB unreachable at startup…'] }) },
  { re: /(DataIntegrityViolationException|SQLIntegrityConstraintViolationException|ConstraintViolationException)$/, hint: msg => ({ title: 'The database refused the data (a constraint)', text: msg.split(';')[0] || 'Unique key, foreign key, NOT NULL or check constraint violated.',
    check: ['Duplicate entry → unique key. Cannot add or update a child row → foreign key. Column cannot be null → missing value.'] }) },
  { re: /(SQLSyntaxErrorException|BadSqlGrammarException)$/, hint: msg => ({ title: 'The SQL is invalid for this database', text: msg.split(';')[0],
    check: ['Unknown column or table (migration not run?), reserved word, or wrong dialect.'] }) },
  { re: /(CannotGetJdbcConnectionException|SQLTransientConnectionException|CannotCreateTransactionException)$/, hint: msg => ({ title: 'Could not get a database connection', text: /request timed out/.test(msg) ? 'The connection pool was exhausted — every connection was busy.' : msg.split('\n')[0],
    check: ['Pool exhausted: slow queries, leaked connections, or pool too small (HikariCP maximumPoolSize).', 'Database unreachable: host, port, security group, credentials.'] }) },
  { re: /(SQLTimeoutException|QueryTimeoutException)$/, hint: () => ({ title: 'A database query took too long', text: 'The query exceeded its timeout.', check: ['Check the query plan (missing index?) and locks held by other transactions.'] }) },
  { re: /(SQLException|PSQLException|DataAccessException)$/, hint: msg => ({ title: 'Database error', text: msg.split('\n')[0], check: ['The SQLState / vendor code in the message tells you the category.'] }) },
  { re: /(OptimisticLockingFailureException|OptimisticLockException|StaleObjectStateException)$/, hint: () => ({ title: 'Someone else changed the record first', text: 'The version field changed between reading and saving.',
    check: ['Reload and retry, or tell the user the data changed.'] }) },
  { re: /LazyInitializationException$/, hint: () => ({ title: 'Lazy data loaded after the session closed', text: 'A lazy relation was read outside a transaction.',
    check: ['Fetch it in the query (join fetch / entity graph) or map to a DTO inside the transaction.'] }) },
  { re: /(ConnectException|HttpHostConnectException)$/, hint: msg => ({ title: 'Connection refused', text: msg || 'Nothing was listening at that host and port.',
    check: ['Is the other service running? Right host/port for this environment?', 'Security group / firewall, or localhost used inside a container.'] }) },
  { re: /(SocketTimeoutException|HttpTimeoutException|ReadTimeoutException|ConnectTimeoutException|TimeoutException)$/, hint: msg => ({ title: 'A call took too long', text: msg || 'A network call or task timed out.',
    check: ['Is the other service slow or overloaded?', 'Check the configured connect/read timeouts and add retries with backoff where safe.'] }) },
  { re: /UnknownHostException$/, hint: msg => ({ title: 'Host name could not be resolved', text: msg ? `“${msg}” was not found in DNS.` : 'DNS lookup failed.',
    check: ['Typo in the URL, wrong environment config, or private DNS not reachable from here.'] }) },
  { re: /(SSLHandshakeException|SSLException|CertPathBuilderException|SunCertPathBuilderException)$/, hint: () => ({ title: 'TLS / certificate problem', text: 'The secure connection could not be set up.',
    check: ['"PKIX path building failed" → the server certificate is not trusted by this JVM (add the CA to the truststore).', 'Expired certificate or wrong host name.'] }) },
  { re: /ResourceAccessException$/, hint: msg => ({ title: 'An HTTP call failed before getting a response', text: msg.split(';')[0], check: ['See the Caused by: timeout, connection refused or DNS.'] }) },
  { re: /(HttpClientErrorException|HttpServerErrorException|WebClientResponseException|FeignException)(\$\w+)?$/, hint: msg => { const m = /(\d{3})/.exec(msg);
    return { title: `The other service answered with an error${m ? ' (' + m[1] + ')' : ''}`, text: msg.slice(0, 300),
      check: ['4xx: our request was wrong (auth, body, URL). 5xx: their side failed — check their logs.'] }; } },
  { re: /(AccessDeniedException|AuthorizationDeniedException)$/, hint: msg => ({ title: 'Access denied', text: msg || 'The user or process lacked permission.',
    check: ['Spring Security: missing role/authority for this endpoint.', 'File system: the process cannot read or write that path.', 'AWS: the IAM role lacks the action on that resource.'] }) },
  { re: /(AuthenticationException|BadCredentialsException|InsufficientAuthenticationException|ExpiredJwtException|JwtException)$/, hint: msg => ({ title: 'Authentication failed', text: msg || 'The caller is not logged in or the token is invalid/expired.',
    check: ['Check the Authorization header and token expiry (JWT Decoder can help).'] }) },
  { re: /(S3Exception|AmazonS3Exception|AmazonServiceException|AwsServiceException|SdkClientException)$/, hint: msg => ({ title: 'AWS call failed', text: msg.slice(0, 300),
    check: ['Status 403 → IAM permissions or bucket policy. 404 → wrong bucket/key/region.', 'SdkClientException → network or credentials not found.'] }) },
  { re: /(ClassNotFoundException|NoClassDefFoundError|NoSuchMethodError|NoSuchFieldError|AbstractMethodError|IncompatibleClassChangeError)$/, hint: msg => ({ title: 'Library version mismatch', text: msg ? `Missing or changed: ${msg}` : 'A class or method that existed at compile time is missing at runtime.',
    check: ['Two versions of a library on the classpath — run mvn dependency:tree and look for conflicts.'] }) },
  { re: /(FileNotFoundException|NoSuchFileException)$/, hint: msg => ({ title: 'File not found', text: msg, check: ['Path relative to the wrong working directory, or a classpath resource read as a file inside a jar.'] }) },
  { re: /(ExecutionException|CompletionException|InvocationTargetException|UndeclaredThrowableException|UncheckedIOException|RuntimeException)$/, hint: () => ({ title: 'A wrapper exception', text: 'This exception only wraps another one.',
    check: ['The real problem is in the Caused by.'] }) },
];

export function hintFor(ex: Ex): Hint | null {
  for (const h of HINTS) {
    if (!h.re.test(ex.cls)) continue;
    const hint = h.hint(ex.message);
    // Jackson names the field: (through reference chain: com.x.OrderRequest["orderDate"]).
    const ref = /through reference chain: ([\w.$]+)((?:\["[^"]*"\]|\[\d+\])+)/.exec(ex.message);
    if (ref && /jackson/.test(ex.cls)) {
      const field = [...ref[2].matchAll(/\["([^"]*)"\]|\[(\d+)\]/g)].map(m => m[1] ?? `[${m[2]}]`).join('.').replace(/\.\[/g, '[');
      hint.text = `Field “${field}” of ${simpleName(ref[1])}. ${hint.text}`;
    }
    return hint;
  }
  return null;
}

// ── Export ─────────────────────────────────────────────────────────────────

const exLine = (e: Ex) => `${e.kind === 'cause' ? 'Caused by: ' : e.kind === 'suppressed' ? 'Suppressed: ' : ''}${e.cls}${e.message ? ': ' + e.message : ''}`;

/** The trace with only your frames, framework runs replaced by a count. */
export function cleanedTrace(t: Trace, pkg: string): string {
  const out: string[] = [];
  for (const e of t.chain) {
    out.push(exLine(e));
    for (const s of segments(e.frames, pkg)) {
      if (s.type === 'frame') out.push(`    at ${s.frame.raw.replace(/^at\s+/, '')}`);
      else if (s.type === 'fold') out.push(`    … ${s.frames.length} framework frames (${s.names.join(', ')})`);
      else out.push(`    ↻ ${s.frames.length} frame${s.frames.length === 1 ? '' : 's'} repeated ${s.times} times: ${s.frames.map(frameLabel).join(' → ')}`);
    }
    if (e.more) out.push(`    ... ${e.more} more`);
  }
  return out.join('\n');
}

export function summary(t: Trace, pkg: string): string {
  const r = rootCause(t);
  const f = yourFrame(t, pkg);
  const h = hintFor(r);
  return [
    `Root cause: ${r.cls}${r.message ? ': ' + r.message.split('\n')[0] : ''}`,
    f ? `In our code at: ${f.cls}.${f.method}(${f.file ?? f.where ?? ''}${f.line != null ? ':' + f.line : ''})` : '',
    h ? `Meaning: ${h.title}. ${h.text}` : '',
  ].filter(Boolean).join('\n');
}

export function markdown(t: Trace, pkg: string, jira: boolean): string {
  const r = rootCause(t);
  const f = yourFrame(t, pkg);
  const h = hintFor(r);
  const code = (s: string) => jira ? `{{${s}}}` : '`' + s + '`';
  const b = (s: string) => jira ? `*${s}*` : `**${s}**`;
  const lines = [
    `${b('Root cause:')} ${code(r.cls)}${r.message ? ' — ' + r.message.split('\n')[0] : ''}`,
    f ? `${b('Where (our code):')} ${code(`${f.cls}.${f.method}`)} at ${code(`${f.file ?? f.where ?? ''}${f.line != null ? ':' + f.line : ''}`)}` : '',
    h ? `${b('What it usually means:')} ${h.title}. ${h.text}` : '',
    '',
    jira ? '{code:java}' : '```java',
    cleanedTrace(t, pkg),
    jira ? '{code}' : '```',
  ];
  return lines.filter((l, i) => l || i === 3).join('\n');
}

// ── Example ────────────────────────────────────────────────────────────────

export const SAMPLE = `2026-12-21 10:42:17.381 ERROR 41 --- [nio-8080-exec-7] o.a.c.c.C.[.[.[/].[dispatcherServlet]    : Servlet.service() for servlet [dispatcherServlet] in context with path [] threw exception [Request processing failed: org.springframework.dao.DuplicateKeyException: Write operation error on server localhost:27017. Write error: WriteError{code=11000, message='E11000 duplicate key error collection: shop.orders index: orderRef_1 dup key: { orderRef: "ORD-24017" }', details={}}.] with root cause
org.springframework.web.util.NestedServletException: Request processing failed: org.springframework.dao.DuplicateKeyException: Write operation error on server localhost:27017
\tat org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1019)
\tat org.springframework.web.servlet.FrameworkServlet.doPost(FrameworkServlet.java:914)
\tat jakarta.servlet.http.HttpServlet.service(HttpServlet.java:590)
\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:885)
\tat org.apache.catalina.core.ApplicationFilterChain.internalDoFilter(ApplicationFilterChain.java:205)
\tat org.apache.catalina.core.ApplicationFilterChain.doFilter(ApplicationFilterChain.java:149)
\tat com.example.common.web.TraceIdFilter.doFilterInternal(TraceIdFilter.java:38)
\tat org.springframework.web.filter.OncePerRequestFilter.doFilter(OncePerRequestFilter.java:116)
\tat org.apache.catalina.core.ApplicationFilterChain.internalDoFilter(ApplicationFilterChain.java:174)
\tat org.apache.catalina.core.StandardWrapperValve.invoke(StandardWrapperValve.java:167)
\tat org.apache.catalina.core.StandardContextValve.invoke(StandardContextValve.java:90)
\tat org.apache.coyote.http11.Http11Processor.service(Http11Processor.java:391)
\tat org.apache.tomcat.util.net.NioEndpoint$SocketProcessor.doRun(NioEndpoint.java:1744)
\tat java.base/java.util.concurrent.ThreadPoolExecutor.runWorker(ThreadPoolExecutor.java:1144)
\tat java.base/java.lang.Thread.run(Thread.java:1583)
Caused by: org.springframework.dao.DuplicateKeyException: Write operation error on server localhost:27017. Write error: WriteError{code=11000, message='E11000 duplicate key error collection: shop.orders index: orderRef_1 dup key: { orderRef: "ORD-24017" }', details={}}.
\tat org.springframework.data.mongodb.core.MongoExceptionTranslator.translateExceptionIfPossible(MongoExceptionTranslator.java:106)
\tat org.springframework.data.mongodb.core.MongoTemplate.potentiallyConvertRuntimeException(MongoTemplate.java:3083)
\tat org.springframework.data.mongodb.core.MongoTemplate.insertDocument(MongoTemplate.java:1508)
\tat org.springframework.data.mongodb.repository.support.SimpleMongoRepository.save(SimpleMongoRepository.java:93)
\tat jdk.proxy2/jdk.proxy2.$Proxy142.save(Unknown Source)
\tat com.example.order.service.OrderService.create(OrderService.java:88)
\tat com.example.order.service.OrderService$$SpringCGLIB$$0.create(<generated>)
\tat com.example.order.api.OrderController.create(OrderController.java:54)
\tat java.base/jdk.internal.reflect.DirectMethodHandleAccessor.invoke(DirectMethodHandleAccessor.java:103)
\tat java.base/java.lang.reflect.Method.invoke(Method.java:580)
\tat org.springframework.web.method.support.InvocableHandlerMethod.doInvoke(InvocableHandlerMethod.java:255)
\tat org.springframework.web.servlet.mvc.method.annotation.ServletInvocableHandlerMethod.invokeAndHandle(ServletInvocableHandlerMethod.java:118)
\tat org.springframework.web.servlet.DispatcherServlet.doDispatch(DispatcherServlet.java:1089)
\tat org.springframework.web.servlet.FrameworkServlet.processRequest(FrameworkServlet.java:1011)
\t... 14 common frames omitted
Caused by: com.mongodb.MongoWriteException: E11000 duplicate key error collection: shop.orders index: orderRef_1 dup key: { orderRef: "ORD-24017" }
\tat com.mongodb.client.internal.MongoCollectionImpl.executeSingleWriteRequest(MongoCollectionImpl.java:1045)
\tat com.mongodb.client.internal.MongoCollectionImpl.executeInsertOne(MongoCollectionImpl.java:498)
\tat com.mongodb.client.internal.MongoCollectionImpl.insertOne(MongoCollectionImpl.java:482)
\tat org.springframework.data.mongodb.core.MongoTemplate.lambda$insertDocument$16(MongoTemplate.java:1502)
\tat org.springframework.data.mongodb.core.MongoTemplate.execute(MongoTemplate.java:604)
\tat org.springframework.data.mongodb.core.MongoTemplate.insertDocument(MongoTemplate.java:1496)
\t... 22 common frames omitted
2026-12-21 10:42:19.004  WARN 41 --- [nio-8080-exec-2] .w.s.m.s.DefaultHandlerExceptionResolver : Resolved [org.springframework.http.converter.HttpMessageNotReadableException: JSON parse error]
org.springframework.http.converter.HttpMessageNotReadableException: JSON parse error: Cannot deserialize value of type \`java.time.LocalDate\` from String "21/12/2026": Failed to deserialize java.time.LocalDate
\tat org.springframework.http.converter.json.AbstractJackson2HttpMessageConverter.readJavaType(AbstractJackson2HttpMessageConverter.java:406)
\tat org.springframework.web.servlet.mvc.method.annotation.RequestResponseBodyMethodProcessor.readWithMessageConverters(RequestResponseBodyMethodProcessor.java:163)
\tat org.springframework.web.servlet.DispatcherServlet.doDispatch(DispatcherServlet.java:1089)
\tat java.base/java.lang.Thread.run(Thread.java:1583)
Caused by: com.fasterxml.jackson.databind.exc.InvalidFormatException: Cannot deserialize value of type \`java.time.LocalDate\` from String "21/12/2026": Failed to deserialize java.time.LocalDate
 at [Source: (org.springframework.util.StreamUtils$NonClosingInputStream); line: 1, column: 38] (through reference chain: com.example.order.api.dto.OrderRequest["orderDate"])
\tat com.fasterxml.jackson.databind.exc.InvalidFormatException.from(InvalidFormatException.java:67)
\tat com.fasterxml.jackson.databind.DeserializationContext.weirdStringException(DeserializationContext.java:1958)
\tat com.fasterxml.jackson.databind.deser.std.StdDeserializer._deserializeFromString(StdDeserializer.java:290)
\tat com.fasterxml.jackson.databind.ObjectMapper._readMapAndClose(ObjectMapper.java:4825)
\t... 3 common frames omitted
`;
