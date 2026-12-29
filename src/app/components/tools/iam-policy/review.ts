/** Decides what was pasted (policy or security group), runs the right analysis, and writes the Markdown report. */
import { Analysis, Finding, PolicyDoc, SEV_ORDER, TYPE_LABEL, analyze, counts, findPolicies, parseJson } from './policy';
import { SgAnalysis, analyzeRules, portText, rulesFromJson, rulesFromLines } from './sg';

export type Review =
  | { kind: 'empty' }
  | { kind: 'error'; message: string }
  | { kind: 'policy'; docs: PolicyDoc[]; pick: number; result: Analysis }
  | { kind: 'sg'; result: SgAnalysis };

export function review(text: string, pick = 0): Review {
  const t = text.trim();
  if (!t) return { kind: 'empty' };
  if (!/^[[{]|^jsonencode/.test(t)) {
    const rules = rulesFromLines(t);
    if (rules) return { kind: 'sg', result: analyzeRules(rules, 0) };
    return { kind: 'error', message: 'Paste a policy as JSON, security-group JSON from the AWS CLI, or rule lines like “tcp 22 0.0.0.0/0”.' };
  }
  const p = parseJson(t);
  if (p.error !== undefined) return { kind: 'error', message: `Not valid JSON: ${p.error}` };
  const sg = rulesFromJson(p.value);
  if (sg) return { kind: 'sg', result: analyzeRules(sg.rules, sg.groups) };
  const docs = findPolicies(p.value);
  if (!docs.length) return { kind: 'error', message: 'No policy found — expected a "Statement" (or security-group JSON with IpPermissions).' };
  const i = Math.min(pick, docs.length - 1);
  return { kind: 'policy', docs, pick: i, result: analyze(docs[i]) };
}

const SEV_MD: Record<string, string> = { high: '🔴 High', medium: '🟠 Medium', low: '🟡 Low', info: '🔵 Info' };

function findingsMd(f: Finding[]): string {
  if (!f.length) return '_No issues found._\n';
  return f.map(x => `- **${SEV_MD[x.sev]} — ${x.title}**: ${x.detail}${x.fix ? `\n  - Fix: ${x.fix}` : ''}`).join('\n') + '\n';
}

function countsLine(f: Finding[]): string {
  const c = counts(f);
  return SEV_ORDER.map(s => `${c[s]} ${s}`).join(' · ');
}

export function reportMarkdown(r: Review): string {
  if (r.kind === 'policy') {
    const a = r.result;
    const st = a.statements.map(s => `${s.index}. ${s.sid ? `**${s.sid}** — ` : ''}${s.sentence}`).join('\n');
    return `## IAM policy review\n\n**Type:** ${TYPE_LABEL[a.type]}  \n**Score:** ${a.score}/100 (${countsLine(a.findings)})\n\n### Findings\n\n${findingsMd(a.findings)}\n### What each statement does\n\n${st}\n`;
  }
  if (r.kind === 'sg') {
    const a = r.result;
    const rows = a.rules.map(x => `| ${x.group || '—'} | ${x.dir} | ${portText(x)} | ${x.source} | ${x.sev ? SEV_MD[x.sev] : ''} ${x.note} |`).join('\n');
    return `## Security group review\n\n**Score:** ${a.score}/100 (${countsLine(a.findings)})\n\n### Findings\n\n${findingsMd(a.findings)}\n### Rules\n\n| Group | Direction | Ports | Source / destination | Note |\n|---|---|---|---|---|\n${rows}\n`;
  }
  return '';
}

export const EXAMPLES: Array<{ label: string; text: string }> = [
  { label: 'Overly broad dev policy', text: JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'DevData', Effect: 'Allow', Action: ['s3:*', 'dynamodb:*'], Resource: '*' },
      { Sid: 'DeployLambdas', Effect: 'Allow', Action: ['lambda:*', 'iam:PassRole'], Resource: '*' },
      { Sid: 'ManageOwnAccess', Effect: 'Allow', Action: ['iam:CreatePolicyVersion', 'iam:AttachRolePolicy', 'iam:Get*', 'iam:List*'], Resource: '*' },
      { Sid: 'EverythingButBilling', Effect: 'Allow', NotAction: ['aws-portal:*', 'account:*'], Resource: '*' },
    ],
  }, null, 2) },
  { label: 'Public S3 bucket', text: JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'PublicRead', Effect: 'Allow', Principal: '*', Action: 's3:GetObject', Resource: 'arn:aws:s3:::sample-assets/*' },
      { Sid: 'PublicList', Effect: 'Allow', Principal: { AWS: '*' }, Action: 's3:ListBucket', Resource: 'arn:aws:s3:::sample-assets/*' },
      { Sid: 'PartnerUpload', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::111122223333:role/partner-uploader' }, Action: ['s3:PutObject', 's3:PutObjectAcl'], Resource: 'arn:aws:s3:::sample-assets/partner/*' },
    ],
  }, null, 2) },
  { label: 'Least-privilege Lambda role', text: JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'Logs', Effect: 'Allow', Action: ['logs:CreateLogStream', 'logs:PutLogEvents'], Resource: 'arn:aws:logs:us-east-1:123456789012:log-group:/aws/lambda/order-sync:*' },
      { Sid: 'Orders', Effect: 'Allow', Action: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query'], Resource: ['arn:aws:dynamodb:us-east-1:123456789012:table/orders', 'arn:aws:dynamodb:us-east-1:123456789012:table/orders/index/*'] },
      { Sid: 'Queue', Effect: 'Allow', Action: ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'], Resource: 'arn:aws:sqs:us-east-1:123456789012:order-events' },
      { Sid: 'DecryptViaSecrets', Effect: 'Allow', Action: 'kms:Decrypt', Resource: 'arn:aws:kms:us-east-1:123456789012:key/1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d', Condition: { StringEquals: { 'kms:ViaService': 'secretsmanager.us-east-1.amazonaws.com' } } },
    ],
  }, null, 2) },
  { label: 'Cross-account + GitHub trust', text: JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Sid: 'Partner', Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::444455556666:root' }, Action: 'sts:AssumeRole', Condition: { StringEquals: { 'sts:ExternalId': 'sample-7f3c9a' } } },
      { Sid: 'OpsAccount', Effect: 'Allow', Principal: { AWS: '777788889999' }, Action: 'sts:AssumeRole' },
      { Sid: 'GitHubDeploy', Effect: 'Allow', Principal: { Federated: 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com' }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' } } },
    ],
  }, null, 2) },
  { label: 'Security group', text: JSON.stringify({
    SecurityGroups: [{
      GroupId: 'sg-0a1b2c3d4e5f60718', GroupName: 'sample-api-prod',
      IpPermissions: [
        { IpProtocol: 'tcp', FromPort: 443, ToPort: 443, IpRanges: [{ CidrIp: '0.0.0.0/0', Description: 'HTTPS' }], Ipv6Ranges: [{ CidrIpv6: '::/0' }] },
        { IpProtocol: 'tcp', FromPort: 22, ToPort: 22, IpRanges: [{ CidrIp: '0.0.0.0/0', Description: 'temp debug' }] },
        { IpProtocol: 'tcp', FromPort: 27017, ToPort: 27017, IpRanges: [{ CidrIp: '10.0.0.0/16' }] },
        { IpProtocol: 'tcp', FromPort: 3306, ToPort: 3306, IpRanges: [{ CidrIp: '0.0.0.0/0', Description: 'reporting tool' }] },
        { IpProtocol: 'tcp', FromPort: 8080, ToPort: 8080, UserIdGroupPairs: [{ GroupId: 'sg-0lb0000000000001', Description: 'from ALB' }] },
      ],
      IpPermissionsEgress: [{ IpProtocol: '-1', IpRanges: [{ CidrIp: '0.0.0.0/0' }] }],
    }],
  }, null, 2) },
];
