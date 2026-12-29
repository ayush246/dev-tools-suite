/**
 * Example files for "Try an example". Every key is random and made up at run time — the
 * prefixes are split so this source file itself never trips a secret scanner.
 */
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function rand(n: number, cs = ALNUM): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return [...b].map(x => cs[x % cs.length]).join('');
}
const b64url = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export function exampleFiles(): { path: string; text: string }[] {
  const aws = 'AK' + 'IA' + rand(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
  const jwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: 'user-07', exp: Math.floor(Date.now() / 1000) + 86400 * 30 })}.${rand(43)}`;
  return [
    {
      path: 'order-service/.env',
      text: `# EXAMPLE — every value below is random and made up
APP_NAME=order-service
PORT=8080
DB_URL=postgres://order:${rand(6)}Monsoon!${rand(3)}@db.internal:5432/shop
AWS_ACCESS_KEY_ID=${aws}
AWS_SECRET_ACCESS_KEY=${rand(40, ALNUM + '/+')}
RAZORPAY_KEY_ID=rzp_` + `live_${rand(14)}
RAZORPAY_KEY_SECRET="${rand(24)}"
SLACK_WEBHOOK=https://hooks.slack.com/` + `services/T${rand(9, 'ABCDEFGHJK0123456789')}/B${rand(9, 'ABCDEFGHJK0123456789')}/${rand(24)}
LOG_LEVEL=info
`,
    },
    {
      path: 'order-service/src/config.ts',
      text: `// EXAMPLE — made-up values
export const config = {
  apiBase: 'https://api.example.com',
  password: process.env.DB_PASSWORD,          // fine: read from the environment
  githubToken: 'gh' + 'p_${rand(36)}',
  stripeKey: 'sk_' + 'test_${rand(24)}',
  sendgridKey: 'SG.${rand(22)}.${rand(43)}',
  timeoutMs: 5000,
};

// Pasted from a support ticket while debugging:
// Authorization: Bearer ${jwt}
`.replace("'gh' + 'p_", "'ghp_").replace("'sk_' + 'test_", "'sk_test_"),
    },
    {
      path: 'order-service/deploy/server.key',
      text: `-----BEGIN ${'PRIVATE'} KEY-----
MIIEv${rand(59, ALNUM + '+/')}
${rand(64, ALNUM + '+/')}
${rand(64, ALNUM + '+/')}
${rand(20, ALNUM + '+/')}==
-----END ${'PRIVATE'} KEY-----
`,
    },
    {
      path: 'order-service/README.md',
      text: `# Order service

Copy \`.env.example\` to \`.env\` and set \`DB_PASSWORD=<your password>\`.
Never commit real keys — use the team's secrets manager.
`,
    },
  ];
}
