/** A made-up "Last 100 lines" download: a bad deployment takes the app down for a few minutes. */
const D = '2026/12/27', L = 'Dec 27', A = '27/Dec/2026';
const RULE = '----------------------------------------';
const pad = (n: number) => String(n).padStart(2, '0');

function access(): string {
  const out: string[] = [];
  const line = (min: number, s: number, req: string, status: number, ua: string, ip: string) =>
    out.push(`172.31.8.14 - - [${A}:09:${pad(min)}:${pad(s)} +0000] "${req} HTTP/1.1" ${status} ${status >= 500 ? 150 : 1840} "-" "${ua}" "${ip}"`);
  const pages = ['GET /api/products', 'GET /api/products/4821', 'POST /api/orders', 'GET /api/orders/911?email=asha.demo%40example.com', 'GET /login'];
  for (let m = 0; m < 30; m++) {
    const down = m >= 12 && m < 17;
    line(m, 5, 'GET /health', down ? 502 : 200, 'ELB-HealthChecker/2.0', '-');
    for (let k = 0; k < 2 + (m % 4); k++) line(m, 12 + k * 9, pages[(m + k) % pages.length], down ? 502 : 200, 'Mozilla/5.0', `203.0.113.${10 + k}`);
    if (m % 7 === 3) line(m, 55, 'GET /wp-login.php', 404, 'curl/8.5', '198.51.100.7');
  }
  return out.join('\n');
}

function nginx(): string {
  const out: string[] = [];
  for (let m = 12; m < 17; m++) for (const s of [5, 12, 21])
    out.push(`${D} 09:${pad(m)}:${pad(s)} [error] 2211#2211: *${m * 31 + s} connect() failed (111: Connection refused) while connecting to upstream, client: 172.31.8.14, server: , request: "GET /api/products HTTP/1.1", upstream: "http://127.0.0.1:8080/api/products", host: "shop.example.com"`);
  out.push(`${D} 09:22:40 [error] 2211#2211: *901 client intended to send too large body: 7340032 bytes, client: 172.31.8.14, server: , request: "POST /api/uploads HTTP/1.1", host: "shop.example.com"`);
  return out.join('\n');
}

const engine = `${D} 09:11:20.101223 [INFO] Starting EBPlatform-PlatformEngine
${D} 09:11:20.112031 [INFO] Engine received EB command cfn-hup-exec
${D} 09:11:20.301442 [INFO] Engine command: (app-deploy)
${D} 09:11:21.004412 [INFO] Executing instruction: StageApplication
${D} 09:11:24.550120 [INFO] Executing instruction: RunAppDeployPreBuildHooks
${D} 09:11:25.120331 [INFO] Executing instruction: Use NPM to install dependencies
${D} 09:11:52.730114 [INFO] Executing instruction: FlipApplication
${D} 09:11:54.210007 [INFO] Executing instruction: start X-Ray
${D} 09:11:55.018220 [INFO] CommandService Response: {"status":"SUCCESS","api_version":"1.0"}
${D} 09:11:55.020113 [INFO] Platform Engine finished execution on command: app-deploy
${D} 09:16:10.101223 [INFO] Starting EBPlatform-PlatformEngine
${D} 09:16:10.301442 [INFO] Engine command: (app-deploy)
${D} 09:16:11.004412 [INFO] Executing instruction: StageApplication
${D} 09:16:14.120331 [INFO] Executing instruction: Use NPM to install dependencies
${D} 09:16:43.730114 [INFO] Executing instruction: FlipApplication
${D} 09:16:46.018220 [INFO] CommandService Response: {"status":"SUCCESS","api_version":"1.0"}
${D} 09:16:46.020113 [INFO] Platform Engine finished execution on command: app-deploy`;

function web(): string {
  const p = (t: string, m: string) => `${L} ${t} ip-172-31-20-5 web[2290]: ${m}`;
  const out = [p('09:02:11', 'INFO order created id=88121 customer=asha.demo@example.com')];
  for (let i = 0; i < 5; i++) {
    const t = `09:1${2 + i}:01`;
    out.push(p(t, 'node:internal/modules/cjs/loader:1228'), p(t, '  throw err;'), p(t, '  ^'), p(t, ''),
      p(t, "Error: Cannot find module './lib/payments'"), p(t, 'Require stack:'), p(t, '- /var/app/current/server.js'),
      p(t, '    at Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)'), p(t, '    at Object.<anonymous> (/var/app/current/server.js:14:18)'));
  }
  out.push(p('09:16:47', 'INFO Server running on port 8080'));
  for (const [t, id] of [['09:19:30', 88140], ['09:24:02', 88152], ['09:27:45', 88163]])
    out.push(p(String(t), `ERROR order ${id} could not be confirmed: connect ETIMEDOUT 10.0.4.12:5432`), p(String(t), '    at TCPConnectWrap.afterConnect (node:net:1611:16)'));
  for (const [t, level, msg, extra] of [['09:20:10', 'info', 'Payment started', { orderId: 88141 }], ['09:20:13', 'warn', 'Payment provider is slow, trying again', { attempt: 2 }],
    ['09:20:15', 'info', 'Payment confirmed', { orderId: 88141, tookMs: 5120 }]] as const)
    out.push(p(t, JSON.stringify({ level, msg, requestId: 'req-7f3a91c2', service: 'payments', ...extra })));
  return out.join('\n');
}

export function exampleText(): string {
  return ([['eb-engine.log', engine], ['web.stdout.log', web()], ['nginx/access.log', access()], ['nginx/error.log', nginx()]] as const)
    .map(([n, t]) => `${RULE}\n/var/log/${n}\n${RULE}\n${t}\n`).join('\n\n');
}
