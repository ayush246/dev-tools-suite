/** Cron helpers shared by the Cron Generator and the Home page's paste detection. */
const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function matchField(val: number, expr: string): boolean {
  if (expr === '*') return true;
  if (expr.includes(',')) return expr.split(',').some(e => matchField(val, e.trim()));
  if (expr.includes('/')) {
    const [base, stepStr] = expr.split('/');
    const step = parseInt(stepStr);
    if (!step || step < 1) return false;
    let start = 0, end = 99;
    if (base !== '*') {
      if (base.includes('-')) { [start, end] = base.split('-').map(Number); }
      else { start = parseInt(base); end = start; }
    }
    for (let i = start; i <= end; i += step) { if (i === val) return true; }
    return false;
  }
  if (expr.includes('-')) {
    const [a, b] = expr.split('-').map(Number);
    return val >= a && val <= b;
  }
  return parseInt(expr) === val;
}

export function validateCron(expr: string): boolean {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every(p => /^[\d,\-\/*]+$/.test(p) && p.length > 0);
}

export function getNextRuns(expr: string, count: number): Date[] {
  if (!validateCron(expr)) return [];
  const [minE, hourE, domE, monE, dowE] = expr.trim().split(/\s+/);
  const results: Date[] = [];
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = 60 * 24 * 400;
  for (let i = 0; i < limit && results.length < count; i++) {
    const dow = d.getDay();
    const dowMatch = dowE === '*' || matchField(dow, dowE) || (dow === 0 && matchField(7, dowE));
    if (matchField(d.getMinutes(), minE) && matchField(d.getHours(), hourE) &&
        matchField(d.getDate(), domE) && matchField(d.getMonth() + 1, monE) && dowMatch) {
      results.push(new Date(d));
    }
    d.setMinutes(d.getMinutes() + 1);
  }
  return results;
}

// "1-5" → "Mon-Fri", "1,3" → "Mon,Wed"; step values (with a slash) stay numeric.
function names(field: string, list: string[]): string {
  return field.includes('/') ? field : field.replace(/\d+/g, n => list[+n] || n);
}

export function describeCron(expr: string): string {
  if (!validateCron(expr)) return '';
  const [min, hour, dom, month, dow] = expr.trim().split(/\s+/);
  const p2 = (s: string) => s.padStart(2, '0');
  const t = expr.trim();

  if (t === '* * * * *') return 'Every minute';
  if (/^\*\/\d+ \* \* \* \*$/.test(t)) return `Every ${min.split('/')[1]} minutes`;
  if (/^\d+ \* \* \* \*$/.test(t)) return `At minute :${p2(min)} of every hour`;
  if (/^0 \*\/\d+ \* \* \*$/.test(t)) return `Every ${hour.split('/')[1]} hours (on the hour)`;
  if (/^\d+ \d+ \* \* \*$/.test(t)) return `Daily at ${p2(hour)}:${p2(min)}`;
  if (/^\d+ \d+ \* \* [0-7](,[0-7])*$/.test(t)) {
    const dayNames = dow.split(',').map(d => DAYS[parseInt(d)]).join(', ');
    return `Every ${dayNames} at ${p2(hour)}:${p2(min)}`;
  }
  if (/^\d+ \d+ \* \* \d+-\d+$/.test(t)) {
    const [da, db] = dow.split('-').map(Number);
    return `${DAYS[da]}-${DAYS[db]} at ${p2(hour)}:${p2(min)}`;
  }
  if (/^\d+ \d+ \d+ \* \*$/.test(t)) return `Monthly on day ${dom} at ${p2(hour)}:${p2(min)}`;
  if (/^\d+ \d+ 1 1 \*$/.test(t)) return `Yearly on Jan 1st at ${p2(hour)}:${p2(min)}`;
  if (/^\d+ \d+ \d+ \d+ \*$/.test(t)) {
    const mName = MONTHS[parseInt(month)] || month;
    return `On ${mName} ${dom} at ${p2(hour)}:${p2(min)}`;
  }

  const bits: string[] = [];
  bits.push(min === '*' ? 'every minute' : `minute ${min}`);
  if (hour !== '*') bits.push(`hour ${hour}`);
  if (dom !== '*') bits.push(`day-of-month ${dom}`);
  if (month !== '*') bits.push(`month ${names(month, MONTHS)}`);
  if (dow !== '*') bits.push(`weekday ${names(dow, DAYS)}`);
  return 'At ' + bits.join(', ');
}
