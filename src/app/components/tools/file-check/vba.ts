/**
 * Finds VBA macro source code inside a file and reports what it does.
 * Module source is stored with MS-OVBA compression; every module starts with
 * "Attribute VB_Name", which lets us find and validate the compressed blocks by brute force.
 */

export interface MacroFacts {
  modules: number;
  /** Names of procedures that Office runs by itself (Document_Open, Workbook_Open, …). */
  autoRun: string[];
  /** Things the code can do that matter for safety, in plain words. */
  actions: string[];
}

const AUTO = ['AutoOpen', 'Auto_Open', 'Document_Open', 'DocumentOpen', 'AutoExec', 'AutoClose', 'Auto_Close', 'Document_Close', 'DocumentBeforeClose',
  'Workbook_Open', 'Workbook_Activate', 'Workbook_BeforeClose', 'Auto_Activate', 'Document_New', 'AutoNew', 'Presentation_Open'];

const ACTIONS: [RegExp, string][] = [
  [/\bShell\s*\(|WScript\.Shell|\.ShellExecute|\bShell\s+["\w]/i, 'starts other programs'],
  [/powershell|cmd(\.exe)?\s*\/c|mshta|rundll32|regsvr32|certutil|bitsadmin/i, 'runs system commands (PowerShell / cmd)'],
  [/URLDownloadToFile|XMLHTTP|WinHttp|InternetExplorer\.Application|MSXML2\.ServerXMLHTTP/i, 'downloads things from the internet'],
  [/ADODB\.Stream|SaveToFile|\.Write\s|Open\s+.+\s+For\s+(Binary|Output)/i, 'writes files to your computer'],
  [/Scripting\.FileSystemObject|Kill\s|\bFileCopy\b|\bCreateTextFile\b/i, 'reads, copies or deletes files'],
  [/RegWrite|RegRead|CreateObject\s*\(\s*"WScript\.Shell"\s*\)\s*\.Reg/i, 'changes Windows settings (registry)'],
  [/\bEnviron\s*\(|ComputerName|UserName/i, 'reads your user or computer name'],
  [/\b(Declare\s+(PtrSafe\s+)?Function|VirtualAlloc|RtlMoveMemory|CreateThread|kernel32)\b/i, 'calls Windows internals directly'],
  [/(Chr[BW]?\s*\(\s*\d+\s*\)\s*&\s*){6,}|StrReverse|\bCallByName\b/i, 'hides what it does (scrambled text)'],
  [/\.SendMail|Outlook\.Application|\.Recipients\.Add/i, 'sends email'],
];

/** Decompresses one MS-OVBA compressed container starting at `start` (the 0x01 signature byte). */
export function decompressOvba(b: Uint8Array, start: number, maxOut = 2_000_000): Uint8Array | null {
  if (b[start] !== 1) return null;
  const out: number[] = [];
  let p = start + 1;
  while (p + 2 <= b.length && out.length < maxOut) {
    const hdr = b[p] | (b[p + 1] << 8);
    if (((hdr >> 12) & 7) !== 3) break;
    const end = Math.min(p + (hdr & 0xfff) + 3, b.length);
    p += 2;
    const chunkStart = out.length;
    if (!(hdr & 0x8000)) {
      for (let i = 0; i < 4096 && p < b.length; i++) out.push(b[p++]);
      continue;
    }
    while (p < end) {
      const flags = b[p++];
      for (let bit = 0; bit < 8 && p < end; bit++) {
        if (!((flags >> bit) & 1)) { out.push(b[p++]); continue; }
        if (p + 1 >= b.length) return null;
        const token = b[p] | (b[p + 1] << 8);
        p += 2;
        const diff = out.length - chunkStart;
        let bits = 4;
        while ((1 << bits) < diff) bits++;
        bits = Math.max(bits, 4);
        const lenMask = 0xffff >> bits;
        const len = (token & lenMask) + 3;
        const off = (token >> (16 - bits)) + 1;
        if (off > diff) return null;
        for (let k = 0; k < len; k++) out.push(out[out.length - off]);
      }
    }
  }
  return out.length ? Uint8Array.from(out) : null;
}

/** "Attribute VB_" (and the case-insensitive "Attribut" prefix) — every module source starts with it. */
function looksLikeModule(t: string) { return /^Attribut(e)?\s+VB_/i.test(t.slice(0, 40)); }

export function extractVbaSource(b: Uint8Array, limit = 8 * 1024 * 1024): string[] {
  const n = Math.min(b.length - 3, limit);
  const found: string[] = [];
  let lastEnd = -1;
  for (let i = 0; i < n; i++) {
    if (b[i] !== 1 || i <= lastEnd) continue;
    const hdr = b[i + 1] | (b[i + 2] << 8);
    if (((hdr >> 12) & 7) !== 3 || !(hdr & 0x8000)) continue;
    // The first token is always a literal "A" of "Attribute": cheap pre-check before decompressing.
    if (b[i + 4] !== 0x41) continue;
    const out = decompressOvba(b, i);
    if (!out || out.length < 20) continue;
    const text = new TextDecoder('latin1').decode(out);
    if (!looksLikeModule(text)) continue;
    found.push(text);
    lastEnd = i + 3;
  }
  return found;
}

export function macroFacts(b: Uint8Array): MacroFacts {
  const src = extractVbaSource(b);
  const all = src.join('\n');
  const autoRun = AUTO.filter(a => new RegExp(`\\b(Sub|Function)\\s+${a}\\b`, 'i').test(all));
  const actions = ACTIONS.filter(([re]) => re.test(all)).map(([, t]) => t);
  return { modules: src.length, autoRun, actions };
}
