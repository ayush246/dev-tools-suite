/**
 * IAM policy engine: find the policy document in whatever was pasted, describe every statement in
 * plain English, and flag risky patterns. Pure functions, no network, no AWS SDK.
 */
import { LEVEL_LABEL, Level, SERVICES, SERVICE_PRINCIPALS, expand, humanize, isKnown, levelOf, patternRe, serviceName } from './actions';
import { TOO_DEEP, nestedTooDeep } from '../../../lib/platform';

export type Severity = 'high' | 'medium' | 'low' | 'info';
export const SEV_ORDER: Severity[] = ['high', 'medium', 'low', 'info'];

export interface Finding { sev: Severity; title: string; detail: string; fix?: string; stmt?: number }

export type PolicyType = 'identity' | 'trust' | 's3' | 'kms' | 'sqs' | 'sns' | 'lambda' | 'ecr' | 'secrets' | 'resource';

export const TYPE_LABEL: Record<PolicyType, string> = {
  identity: 'Identity policy (attached to a user, group or role)', trust: 'Role trust policy (who can assume the role)',
  s3: 'S3 bucket policy', kms: 'KMS key policy', sqs: 'SQS queue policy', sns: 'SNS topic policy', lambda: 'Lambda resource policy',
  ecr: 'ECR repository policy', secrets: 'Secrets Manager resource policy', resource: 'Resource policy',
};

type Strs = string[];

export interface Principal { kind: 'any' | 'aws' | 'service' | 'federated' | 'canonical'; value: string }

export interface Cond { op: string; key: string; values: string[]; text: string }

export interface ActionInfo { action: string; level?: Level; known: boolean; wildcard: boolean; matches: number; text: string }

export interface ArnInfo { raw: string; service: string; region: string; account: string; resource: string; text: string }

export interface Statement {
  index: number;
  sid?: string;
  effect: string;
  principals: Principal[] | null;     // null = no Principal element (identity policy)
  notPrincipal: boolean;
  actions: ActionInfo[];
  notAction: boolean;
  resources: ArnInfo[];
  notResource: boolean;
  conditions: Cond[];
  sentence: string;
  levels: Level[];
  raw: unknown;
}

export interface PolicyDoc { source: string; doc: Record<string, unknown>; hint?: PolicyType }

export interface Analysis {
  type: PolicyType;
  version?: string;
  statements: Statement[];
  findings: Finding[];
  score: number;
}

// ── Finding the document ───────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Strs => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(textOf) : [textOf(v)]);
/** CloudFormation writes values as { Ref }, { Fn::Sub }, { Fn::GetAtt } or { Fn::Join }: shown as ${…}. */
function textOf(v: unknown): string {
  if (!isObj(v)) return String(v);
  if (typeof v['Ref'] === 'string') return `\${${v['Ref']}}`;
  const sub = v['Fn::Sub'], get = v['Fn::GetAtt'], join = v['Fn::Join'];
  if (sub) return String(Array.isArray(sub) ? sub[0] : sub);
  if (get) return `\${${Array.isArray(get) ? get.join('.') : get}}`;
  if (Array.isArray(join) && Array.isArray(join[1])) return join[1].map(textOf).join(String(join[0]));
  return JSON.stringify(v);
}

const HINTS: Record<string, PolicyType> = {
  AssumeRolePolicyDocument: 'trust', KeyPolicy: 'kms', BucketPolicy: 's3',
};

/** Parse lenient JSON: strips // comments, trailing commas and a Terraform `jsonencode(...)` wrapper. */
export function parseJson(text: string): { value?: unknown; error?: string } {
  let t = text.trim();
  const m = /^jsonencode\s*\(([\s\S]*)\)\s*$/.exec(t);
  if (m) t = m[1];
  if (nestedTooDeep(t)) return { error: TOO_DEEP };
  try { return { value: JSON.parse(t) }; } catch (e) {
    const cleaned = t.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
    try { return { value: JSON.parse(cleaned) }; } catch { return { error: (e as Error).message }; }
  }
}

/** Every policy document inside the pasted value (CLI wrappers, CloudFormation, URL-encoded strings…). */
export function findPolicies(root: unknown): PolicyDoc[] {
  const out: PolicyDoc[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, path: string, hint?: PolicyType, typeName?: string) => {
    if (typeof v === 'string') {
      const s = v.trim();
      if (/^%7B/i.test(s) || s.startsWith('{')) {
        try { const inner = /^%7B/i.test(s) ? decodeURIComponent(s) : s; if (!nestedTooDeep(inner)) walk(JSON.parse(inner), path, hint, typeName); } catch { /* not JSON */ }
      }
      return;
    }
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, hint, typeName)); return; }
    if ('Statement' in v) {
      const h = hint ?? (typeName === 'AWS::S3::BucketPolicy' ? 's3' : typeName === 'AWS::KMS::Key' ? 'kms'
        : typeName === 'AWS::SQS::QueuePolicy' ? 'sqs' : typeName === 'AWS::SNS::TopicPolicy' ? 'sns' : undefined);
      out.push({ source: path || 'document', doc: v as Record<string, unknown>, hint: h });
      return;
    }
    const tn = typeof (v as Record<string, unknown>)['Type'] === 'string' ? (v as Record<string, string>)['Type'] : typeName;
    for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k, HINTS[k] ?? hint, tn);
  };
  walk(root, '');
  // A bare statement or list of statements.
  if (!out.length) {
    if (Array.isArray(root) && root.every(x => isObj(x) && 'Effect' in x)) out.push({ source: 'statements', doc: { Statement: root } });
    else if (isObj(root) && 'Effect' in root) out.push({ source: 'statement', doc: { Statement: [root] } });
  }
  return out;
}

// ── Describing ─────────────────────────────────────────────────────────────

const PUBLIC_RESTRICTING_KEYS = /^(aws:sourceip|aws:sourcevpce?|aws:principalorgid|aws:principalorgpaths|aws:principalaccount|aws:principalarn|aws:sourcearn|aws:sourceaccount|aws:sourceorgid|aws:userid|aws:username|aws:principalservicename|aws:resourceorgid|aws:sourceowner|aws:calledvia)$/i;

const KEY_TEXT: Record<string, string> = {
  'aws:sourceip': "the caller's IP address", 'aws:securetransport': 'HTTPS', 'aws:principalorgid': "the caller's AWS Organization",
  'aws:principalorgpaths': "the caller's organization path", 'aws:principalaccount': "the caller's account", 'aws:principalarn': "the caller's ARN",
  'aws:sourcearn': 'the ARN of the resource making the call', 'aws:sourceaccount': 'the account of the resource making the call',
  'aws:sourceorgid': 'the organization of the resource making the call', 'sts:externalid': 'the external ID',
  'aws:multifactorauthpresent': 'MFA', 'aws:multifactorauthage': 'seconds since MFA sign-in', 'aws:sourcevpce': 'the VPC endpoint',
  'aws:sourcevpc': 'the VPC', 'aws:requestedregion': 'the requested region', 'aws:currenttime': 'the current time',
  'aws:username': 'the IAM user name', 'aws:userid': "the caller's unique ID", 'aws:calledvia': 'the service calling on the user\'s behalf',
  'aws:viaawsservice': 'whether an AWS service makes the call', 'aws:resourceaccount': "the resource's account", 'aws:tagkeys': 'the tag keys in the request',
  'kms:viaservice': 'the AWS service using the key', 'kms:calleraccount': "the caller's account",
  'iam:passedtoservice': 'the service the role is passed to', 's3:x-amz-acl': 'the canned ACL in the request', 's3:prefix': 'the listed prefix',
  's3:x-amz-server-side-encryption': 'the server-side encryption type', 's3:tlsversion': 'the TLS version', 'aws:principaltype': 'the caller type',
  'aws:principalservicename': 'the calling service',
};

const GLOBAL_KEYS = new Set(Object.keys(KEY_TEXT).filter(k => k.startsWith('aws:')).concat([
  'aws:principaltag', 'aws:resourcetag', 'aws:requesttag', 'aws:epochtime', 'aws:tokenissuetime', 'aws:referer', 'aws:useragent',
  'aws:sourceidentity', 'aws:federatedprovider', 'aws:ec2instancesourcevpc', 'aws:ec2instancesourceprivateipv4', 'aws:vpcsourceip',
  'aws:sourceorgpaths', 'aws:resourceorgpaths', 'aws:principalisawsservice', 'aws:calledviafirst', 'aws:calledvialast',
]));

function keyText(key: string): string {
  const k = key.toLowerCase();
  if (KEY_TEXT[k]) return KEY_TEXT[k];
  const tag = /^aws:(principal|resource|request)tag\/(.+)$/i.exec(key);
  if (tag) return `the ${tag[1].toLowerCase() === 'principal' ? "caller's" : tag[1].toLowerCase() === 'resource' ? "resource's" : 'requested'} tag “${tag[2]}”`;
  if (/^token\.actions\.githubusercontent\.com:sub$/i.test(key)) return 'the GitHub repository / branch (sub claim)';
  if (/:aud$/i.test(key)) return 'the token audience';
  if (/:sub$/i.test(key)) return 'the token subject';
  return key;
}

function condText(op: string, key: string, values: string[]): string {
  const ifExists = /IfExists$/.test(op);
  const base = op.replace(/IfExists$/, '').replace(/^(ForAnyValue|ForAllValues):/, '');
  const set = /^ForAnyValue:/.test(op) ? 'any of ' : /^ForAllValues:/.test(op) ? 'all of ' : '';
  const k = key.toLowerCase();
  const list = values.length > 1 ? `one of ${values.map(v => `“${v}”`).join(', ')}` : `“${values[0] ?? ''}”`;
  let t: string;
  if (k === 'aws:securetransport' && base === 'Bool') t = values[0] === 'true' ? 'the request uses HTTPS' : 'the request does not use HTTPS';
  else if (k === 'aws:multifactorauthpresent' && base === 'Bool') t = values[0] === 'true' ? 'the caller signed in with MFA' : 'the caller did not sign in with MFA';
  else if (base === 'Null') t = values[0] === 'true' ? `${keyText(key)} is not set` : `${keyText(key)} is set`;
  else {
    const verb: Record<string, string> = {
      StringEquals: 'is', StringNotEquals: 'is not', StringEqualsIgnoreCase: 'is (any case)', StringNotEqualsIgnoreCase: 'is not (any case)',
      StringLike: 'matches', StringNotLike: 'does not match', ArnEquals: 'is', ArnLike: 'matches', ArnNotEquals: 'is not', ArnNotLike: 'does not match',
      NumericEquals: 'equals', NumericNotEquals: 'does not equal', NumericLessThan: 'is less than', NumericLessThanEquals: 'is at most',
      NumericGreaterThan: 'is more than', NumericGreaterThanEquals: 'is at least', DateEquals: 'is', DateNotEquals: 'is not',
      DateLessThan: 'is before', DateLessThanEquals: 'is on or before', DateGreaterThan: 'is after', DateGreaterThanEquals: 'is on or after',
      Bool: 'is', BinaryEquals: 'equals', IpAddress: 'is in', NotIpAddress: 'is not in',
    };
    t = `${set}${keyText(key)} ${verb[base] ?? base} ${list}`;
  }
  return ifExists ? `${t} (when present)` : t;
}

function describeArn(raw: string): ArnInfo {
  if (raw === '*') return { raw, service: '*', region: '', account: '', resource: '*', text: 'any resource' };
  // The colons inside ${AWS::Region} don't separate anything.
  const p = raw.replace(/\$\{[^}]*\}/g, x => x.replace(/:/g, '\0')).split(':').map(x => x.replace(/\0/g, ':'));
  if (p[0] !== 'arn' || p.length < 6) return { raw, service: '', region: '', account: '', resource: raw, text: raw };
  const [, , service, region, account] = p;
  const resource = p.slice(5).join(':');
  const where = `${region ? ` in ${region}` : ''}${account ? ` (account ${account})` : ''}`;
  const wild = (s: string) => s.includes('*') || s.includes('?');
  let text: string;
  const slash = resource.indexOf('/');
  const [type, name] = slash > 0 ? [resource.slice(0, slash), resource.slice(slash + 1)] : resource.includes(':') ? resource.split(/:(.*)/s) : ['', resource];
  switch (service) {
    case 's3':
      if (!resource.includes('/')) text = wild(resource) ? `buckets matching “${resource}”` : `bucket ${resource}`;
      else {
        const [b, ...rest] = resource.split('/');
        const key = rest.join('/');
        text = key === '*' ? `every object in bucket ${b}` : wild(key) ? `objects matching “${key}” in bucket ${b}` : `object “${key}” in bucket ${b}`;
      }
      break;
    case 'iam': text = `${type || 'IAM'} ${name || resource}${account ? ` in account ${account}` : ''}`; break;
    case 'lambda': text = `Lambda function ${name.split(':')[0] || resource}${where}`; break;
    case 'dynamodb': text = `DynamoDB ${type} ${name}${where}`; break;
    case 'sqs': text = `SQS queue ${resource}${where}`; break;
    case 'sns': text = `SNS topic ${resource}${where}`; break;
    case 'logs': text = `log group ${resource.replace(/^log-group:/, '').replace(/:\*$/, '')}${where}`; break;
    case 'kms': text = `KMS ${type || 'key'} ${name}${where}`; break;
    case 'secretsmanager': text = `secret ${name}${where}`; break;
    case 'ssm': text = `SSM ${type} /${name}${where}`; break;
    default: text = `${serviceName(service)} ${type ? `${type} ` : ''}${name || resource}${where}`;
  }
  if (resource === '*') text = `any ${serviceName(service)} resource${where}`;
  return { raw, service, region, account, resource, text };
}

function describePrincipal(v: unknown): Principal[] {
  if (v === '*') return [{ kind: 'any', value: '*' }];
  if (!isObj(v)) return [{ kind: 'aws', value: String(v) }];
  const out: Principal[] = [];
  for (const [k, x] of Object.entries(v)) {
    for (const s of arr(x)) {
      const kind = k === 'Service' ? 'service' : k === 'Federated' ? 'federated' : k === 'CanonicalUser' ? 'canonical' : s === '*' ? 'any' : 'aws';
      out.push({ kind, value: s });
    }
  }
  return out;
}

export function principalText(p: Principal): string {
  if (p.kind === 'any') return 'anyone (including the public internet)';
  if (p.kind === 'service') return `the ${SERVICE_PRINCIPALS[p.value] ?? p.value.replace(/\.amazonaws\.com$/, '')} service`;
  if (p.kind === 'canonical') return `the canonical user ${p.value.slice(0, 12)}… (usually CloudFront OAI)`;
  if (p.kind === 'federated') {
    if (/token\.actions\.githubusercontent\.com/.test(p.value)) return 'GitHub Actions workflows (OIDC)';
    if (/cognito-identity/.test(p.value)) return 'Cognito identity-pool users';
    if (/saml-provider\/(.+)/.test(p.value)) return `users signed in through SAML provider ${/saml-provider\/(.+)/.exec(p.value)![1]}`;
    if (/oidc-provider\/(.+)/.test(p.value)) return `users signed in through ${/oidc-provider\/(.+)/.exec(p.value)![1]}`;
    return `federated users of ${p.value}`;
  }
  if (/^\d{12}$/.test(p.value)) return `any identity in account ${p.value} that its admins allow`;
  const m = /^arn:aws[\w-]*:(iam|sts)::(\d{12}|aws):(.+)$/.exec(p.value);
  if (m) {
    if (m[3] === 'root') return `any identity in account ${m[2]} that its admins allow`;
    const [type, ...name] = m[3].split('/');
    return `${type.replace('assumed-role', 'assumed role')} ${name.join('/')} in account ${m[2]}`;
  }
  return p.value;
}

function describeAction(a: string): ActionInfo {
  if (a === '*') return { action: a, known: true, wildcard: true, matches: 0, text: 'every action in every AWS service' };
  const [svc, name = ''] = a.split(':');
  const wildcard = /[*?]/.test(a);
  if (!wildcard) {
    const level = levelOf(a);
    return { action: a, level, known: isKnown(a), wildcard, matches: 1, text: `${humanize(name)} (${LEVEL_LABEL[level]})` };
  }
  const m = expand(a);
  const levels = [...new Set(m.map(levelOf))];
  const svcText = svc === '*' ? 'any service' : serviceName(svc);
  if (name === '*') return { action: a, known: true, wildcard, matches: m.length, text: `every ${svcText} action` };
  const prefix = /^([A-Za-z]+)\*$/.exec(name);
  const lv = levels.length ? ` — ${levels.map(l => LEVEL_LABEL[l]).join(', ')}` : '';
  return {
    action: a, level: levels.length === 1 ? levels[0] : undefined, known: m.length > 0, wildcard, matches: m.length,
    text: `${prefix ? `every ${svcText} action starting with “${prefix[1]}”` : `${svcText} actions matching “${name}”`} (${m.length ? `${m.length} known${lv}` : 'none in the built-in list'})`,
  };
}

function joinList(items: string[], max = 3): string {
  if (items.length > max) return `${items.slice(0, max).join(', ')} and ${items.length - max} more`;
  return items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function actionsPhrase(actions: ActionInfo[], not: boolean): string {
  if (!not && actions.some(a => a.action === '*')) return 'do anything in any AWS service';
  const by = new Map<string, string[]>();
  for (const a of actions) {
    const [svc, name = ''] = a.action.split(':');
    const t = name === '*' ? '*' : /[*?]/.test(name) ? `“${name}” actions` : humanize(name);
    by.set(svc, [...(by.get(svc) ?? []), t]);
  }
  const parts = [...by].map(([svc, names]) => names.includes('*') ? `${not ? '' : 'do '}anything in ${serviceName(svc)}`
    : names.length > 4 ? `use ${names.length} ${serviceName(svc)} actions` : `${joinList(names)} (${serviceName(svc)})`);
  return not ? `do anything except ${joinList(parts, 4)}` : joinList(parts, 4);
}

function sentence(s: Omit<Statement, 'sentence' | 'levels'>, type: PolicyType): string {
  const allow = s.effect === 'Allow';
  let who: string;
  if (!s.principals) who = type === 'identity' ? 'whoever has this policy' : 'the caller';
  else {
    const ps = s.principals.map(principalText);
    who = s.notPrincipal ? `everyone except ${joinList(ps)}` : joinList(ps);
  }
  const what = actionsPhrase(s.actions, s.notAction);
  let on = '';
  if (s.resources.length) {
    const rs = s.resources.map(r => r.text);
    on = s.notResource ? ` on every resource except ${joinList(rs)}` : s.resources.some(r => r.raw === '*') ? (type === 'identity' ? ' on any resource' : '') : ` on ${joinList(rs)}`;
  }
  let when = '';
  if (s.conditions.length) {
    const tls = s.conditions.find(c => c.key.toLowerCase() === 'aws:securetransport' && c.op === 'Bool' && c.values[0] === 'false');
    if (!allow && tls && s.conditions.length === 1) when = ' unless the request uses HTTPS';
    else when = `${allow ? ' only when ' : ' when '}${joinList(s.conditions.map(c => c.text), 6).replace(/, (?=[^,]*$)/, ' and ')}`;
  }
  const verb = allow ? 'Allows' : s.effect === 'Deny' ? 'Denies' : `(${s.effect || 'no Effect'})`;
  return `${verb} ${who} to ${what}${on}${when}.`;
}

// ── Analysis ───────────────────────────────────────────────────────────────

function detectType(doc: PolicyDoc, stmts: Statement[]): PolicyType {
  if (doc.hint) return doc.hint;
  const withP = stmts.filter(s => s.principals);
  if (!withP.length) return 'identity';
  const acts = stmts.flatMap(s => s.actions.map(a => a.action.toLowerCase()));
  if (acts.length && acts.every(a => a.startsWith('sts:assumerole') || a === 'sts:tagsession' || a === 'sts:setsourceidentity')) return 'trust';
  const svcs = new Set(acts.map(a => a.split(':')[0]));
  const only = (s: string) => svcs.size === 1 && svcs.has(s);
  if (only('s3') || stmts.some(s => s.resources.some(r => r.service === 's3'))) return 's3';
  if (only('kms')) return 'kms';
  if (only('sqs')) return 'sqs';
  if (only('sns')) return 'sns';
  if (only('lambda')) return 'lambda';
  if (only('ecr')) return 'ecr';
  if (only('secretsmanager')) return 'secrets';
  return 'resource';
}

function normalize(raw: unknown, index: number): Omit<Statement, 'sentence' | 'levels'> {
  const r = isObj(raw) ? raw : {};
  const condObj = isObj(r['Condition']) ? r['Condition'] : {};
  const conditions: Cond[] = [];
  for (const [op, kv] of Object.entries(condObj)) {
    if (!isObj(kv)) continue;
    for (const [key, v] of Object.entries(kv)) {
      const values = arr(v);
      conditions.push({ op, key, values, text: condText(op, key, values) });
    }
  }
  const pr = r['Principal'] ?? r['NotPrincipal'];
  return {
    index, sid: typeof r['Sid'] === 'string' ? r['Sid'] : undefined, effect: String(r['Effect'] ?? ''),
    principals: pr === undefined ? null : describePrincipal(pr), notPrincipal: 'NotPrincipal' in r,
    actions: arr(r['Action'] ?? r['NotAction']).map(a => describeAction(a === '*:*' ? '*' : a)), notAction: 'NotAction' in r,
    resources: arr(r['Resource'] ?? r['NotResource']).map(describeArn), notResource: 'NotResource' in r,
    conditions, raw,
  };
}

/** Does any action in the statement grant `action` (wildcards honoured)? */
function grants(s: Statement, action: string): boolean {
  if (s.notAction) return !s.actions.some(a => patternRe(a.action).test(action));
  return s.actions.some(a => patternRe(a.action).test(action));
}

const ESCALATION = ['iam:CreatePolicyVersion', 'iam:SetDefaultPolicyVersion', 'iam:AttachUserPolicy', 'iam:AttachRolePolicy', 'iam:AttachGroupPolicy',
  'iam:PutUserPolicy', 'iam:PutRolePolicy', 'iam:PutGroupPolicy', 'iam:UpdateAssumeRolePolicy', 'iam:CreateAccessKey', 'iam:CreateLoginProfile',
  'iam:UpdateLoginProfile', 'iam:AddUserToGroup', 'iam:DeleteRolePermissionsBoundary', 'iam:DeleteUserPermissionsBoundary'];
const PASSROLE_PAIRS = ['lambda:CreateFunction', 'lambda:UpdateFunctionCode', 'lambda:UpdateFunctionConfiguration', 'ec2:RunInstances',
  'cloudformation:CreateStack', 'cloudformation:UpdateStack', 'ecs:RunTask', 'ecs:RegisterTaskDefinition'];
const S3_OBJECT_ACTION = /^s3:(get|put|delete|restore|abortmultipart|replicate)object|^s3:listmultipartuploadparts/i;
const S3_BUCKET_ACTION = /^s3:(listbucket|getbucket|putbucket|deletebucket|getlifecycle|putlifecycle|getencryption|putencryption|getreplication|putreplication)/i;

const restricting = (s: Statement) => s.conditions.some(c => PUBLIC_RESTRICTING_KEYS.test(c.key) && !/Not|^Null$/.test(c.op) && !(c.key.toLowerCase() === 'aws:sourceip' && c.values.some(v => /\/0$/.test(v))));

export function analyze(docIn: PolicyDoc): Analysis {
  const findings: Finding[] = [];
  const add = (sev: Severity, title: string, detail: string, fix?: string, stmt?: number) => findings.push({ sev, title, detail, fix, stmt });
  const doc = docIn.doc;
  const version = typeof doc['Version'] === 'string' ? doc['Version'] : undefined;
  const rawStmts = Array.isArray(doc['Statement']) ? doc['Statement'] : doc['Statement'] ? [doc['Statement']] : [];
  const pre = rawStmts.map((r, i) => ({ ...normalize(r, i + 1), sentence: '', levels: [] as Level[] }) as Statement);
  const type = detectType(docIn, pre);
  const statements = pre.map(s => {
    const levels = [...new Set(s.actions.flatMap(a => a.action === '*' || a.action.endsWith(':*') ? (['Write', 'Permissions'] as Level[]) : a.level ? [a.level] : expand(a.action).map(levelOf)))];
    return { ...s, levels, sentence: sentence(s, type) };
  });

  if (!rawStmts.length) add('high', 'No statements', 'The document has no Statement, so it grants nothing.');
  if (!version) add('low', 'Version is missing', 'Without "Version": "2012-10-17" AWS uses the 2008 language, where policy variables such as ${aws:username} are treated as plain text.', 'Add "Version": "2012-10-17".');
  else if (version === '2008-10-17') add('low', 'Old policy language version', '2008-10-17 does not support policy variables.', 'Use "Version": "2012-10-17".');
  else if (version !== '2012-10-17') add('high', 'Invalid Version', `"${version}" is not a valid policy version — AWS will reject the policy.`, 'Use "Version": "2012-10-17".');

  const allow = statements.filter(s => s.effect === 'Allow');
  const hasStar = allow.some(s => !s.notAction && s.actions.some(a => a.action === '*'));

  for (const s of statements) {
    const n = s.index;
    if (s.effect !== 'Allow' && s.effect !== 'Deny') { add('high', 'Invalid Effect', `Statement ${n} has Effect “${s.effect || '(missing)'}”; it must be Allow or Deny.`, undefined, n); continue; }
    if (!s.actions.length) add('high', 'No Action', `Statement ${n} lists no Action or NotAction, so AWS rejects it.`, undefined, n);
    if (!s.resources.length && type === 'identity') add('high', 'No Resource', `Statement ${n} has no Resource; identity policies need one.`, undefined, n);
    // Only for services in the catalogue — elsewhere "unknown" just means "not listed".
    for (const a of s.actions) if (!a.wildcard && !a.known && /^[\w-]+:\w+$/.test(a.action) && SERVICES[a.action.split(':')[0].toLowerCase()]) {
      add('info', 'Action not in the built-in list', `${a.action} (statement ${n}) is not in this tool's list — check the spelling against the AWS docs.`, undefined, n);
    }
    for (const c of s.conditions) {
      const k = c.key.toLowerCase();
      if (k.startsWith('aws:') && !GLOBAL_KEYS.has(k) && !/^aws:(principal|resource|request)tag\//.test(k)) add('low', 'Unknown condition key', `“${c.key}” in statement ${n} is not a known global key, so the condition may never match (typo?).`, undefined, n);
      if (k === 'aws:securetransport' && !/^Bool/.test(c.op)) add('medium', 'aws:SecureTransport needs Bool', `Statement ${n} tests aws:SecureTransport with ${c.op}; use Bool so it matches reliably.`, 'Use "Bool": { "aws:SecureTransport": "false" }.', n);
      if (k === 'aws:sourceip' && c.values.some(v => /\/0$/.test(v)) && !/Not/.test(c.op)) add('medium', 'IP condition allows every address', `Statement ${n} restricts aws:SourceIp to ${c.values.join(', ')}, which is the whole internet.`, 'Use your office / VPN / NAT ranges.', n);
    }

    if (s.effect === 'Deny') {
      const tls = s.conditions.find(c => c.key.toLowerCase() === 'aws:securetransport');
      if (tls && tls.op === 'Bool' && tls.values[0] === 'true') add('high', 'HTTPS deny is reversed', `Statement ${n} denies requests that DO use HTTPS — that blocks normal access.`, 'Change the value to "false" to deny plain-HTTP requests.', n);
      if (s.notAction && s.notResource) add('low', 'Deny with NotAction and NotResource', `Statement ${n} is hard to reason about; double-check what it actually blocks.`, undefined, n);
    }

    // S3 ARN shape: object actions need bucket/*, bucket actions need the bare bucket ARN.
    if (!s.notAction && !s.notResource) {
      const s3r = s.resources.filter(r => r.service === 's3');
      if (s3r.length && s3r.every(r => !r.resource.includes('/')) && s.actions.some(a => S3_OBJECT_ACTION.test(a.action)) && !s.actions.some(a => a.action === '*' || /^s3:\*$/i.test(a.action)))
        add('medium', 'Object actions on a bucket ARN', `Statement ${n} uses object actions (e.g. GetObject) but only lists bucket ARNs, so it never matches any object.`, 'Add “arn:aws:s3:::bucket/*” for object actions.', n);
      if (s3r.length && s3r.every(r => r.resource.includes('/')) && s.actions.some(a => S3_BUCKET_ACTION.test(a.action)))
        add('medium', 'Bucket actions on an object ARN', `Statement ${n} uses bucket actions (e.g. ListBucket) but only lists object ARNs (bucket/*), so those actions never match.`, 'Add the bucket ARN without “/*” for bucket-level actions.', n);
    }

    if (s.effect !== 'Allow') continue;
    const anyRes = s.notResource || s.resources.some(r => r.raw === '*');
    const pub = s.principals?.some(p => p.kind === 'any');

    if (s.notPrincipal) add('high', 'Allow with NotPrincipal', `Statement ${n} allows everyone except the listed principals — that includes anonymous users.`, 'Use Principal with the specific accounts or roles instead.', n);
    if (s.notAction) add('medium', 'Allow with NotAction', `Statement ${n} allows every action except the ones listed, including actions in services added in the future.`, 'List the actions you need instead.', n);
    if (s.notResource) add('medium', 'Allow with NotResource', `Statement ${n} allows access to every resource except the ones listed.`, 'List the resources you need instead.', n);

    if (!s.notAction && s.actions.some(a => a.action === '*')) {
      add(anyRes ? 'high' : 'medium', anyRes ? 'Full administrator access' : 'All actions allowed', `Statement ${n} allows every action${anyRes ? ' on every resource — this is AdministratorAccess' : ''}.`, 'Grant only the actions the workload calls; IAM Access Analyzer can generate a policy from CloudTrail activity.', n);
    } else if (!s.notAction) {
      for (const a of s.actions.filter(x => /^[\w-]+:\*$/.test(x.action))) {
        const svc = a.action.split(':')[0].toLowerCase();
        const high = ['iam', 'kms', 'sts', 'organizations'].includes(svc) && (anyRes || type !== 'identity');
        if (svc === 'kms' && type === 'kms' && s.principals?.every(p => /:root$/.test(p.value) || /^\d{12}$/.test(p.value))) {
          add('info', 'Default key policy statement', `Statement ${n} gives the account full control of this key; IAM policies in that account then decide who may use it. This is the AWS default.`, undefined, n);
          continue;
        }
        add(high ? 'high' : 'medium', `All ${serviceName(svc)} actions`, `Statement ${n} allows ${a.action}${anyRes ? ' on every resource' : ''}.`, 'List only the actions needed.', n);
      }
      const risky = s.levels.filter(l => l === 'Write' || l === 'Permissions');
      if (anyRes && risky.length && type === 'identity' && !s.actions.some(a => /^[\w-]+:\*$/.test(a.action)))
        add('medium', 'Write access on every resource', `Statement ${n} allows ${risky.map(l => LEVEL_LABEL[l]).join(' and ')} actions with Resource “*”.`, 'Scope Resource to the specific ARNs (buckets, tables, queues…).', n);
    }

    if (pub && !restricting(s)) {
      const readOnly = s.levels.every(l => l === 'Read' || l === 'List');
      add('high', readOnly ? 'Public read access' : 'Public access', `Statement ${n} lets anyone on the internet ${actionsPhrase(s.actions, s.notAction)}${s.resources.length ? ` on ${joinList(s.resources.map(r => r.text))}` : ''}.`,
        readOnly && type === 's3' ? 'If this serves a website, put CloudFront in front with Origin Access Control and remove the public statement.' : 'Restrict Principal to specific accounts/roles or add a condition such as aws:PrincipalOrgID or aws:SourceIp.', n);
    }

    if (!hasStar && anyRes && grants(s, 'iam:PassRole') && !s.conditions.some(c => /iam:passedtoservice/i.test(c.key)))
      add('high', 'iam:PassRole on any role', `Statement ${n} can pass any role (even admin roles) to AWS services.`, 'Limit Resource to the specific role ARNs and add an iam:PassedToService condition.', n);

    if (type === 'identity' && !hasStar && anyRes && grants(s, 'sts:AssumeRole'))
      add('medium', 'Can assume any role', `Statement ${n} allows sts:AssumeRole on every role whose trust policy allows this account.`, 'List the role ARNs it needs.', n);

    // Trust and resource policies: principals.
    if (s.principals) {
      for (const p of s.principals) {
        if (p.kind === 'federated' && /token\.actions\.githubusercontent\.com/.test(p.value) && !s.conditions.some(c => /:sub$/i.test(c.key)))
          add('high', 'Any GitHub repository can assume this role', `Statement ${n} trusts GitHub Actions OIDC without a “sub” condition, so workflows in ANY GitHub repo can assume it.`, 'Add StringLike token.actions.githubusercontent.com:sub = "repo:your-org/your-repo:*".', n);
        if (type === 'trust' && p.kind === 'aws' && (/^\d{12}$/.test(p.value) || /:root$/.test(p.value)) && !s.conditions.some(c => /^(sts:externalid|aws:principalorgid|aws:principalarn|aws:sourceidentity)$/i.test(c.key)))
          add('medium', 'Whole account can assume this role', `Statement ${n} trusts every identity in account ${/\d{12}/.exec(p.value)?.[0]}. If that is a third party, anyone they configure can use it.`, 'For third parties add an sts:ExternalId condition; for your own accounts name the role ARNs or use aws:PrincipalOrgID.', n);
        if (type !== 'trust' && p.kind === 'service' && !s.conditions.some(c => /^aws:source(arn|account|orgid)$/i.test(c.key)))
          add('low', 'Service principal without source condition', `Statement ${n} lets ${principalText(p)} act for ANY account's resources (confused deputy).`, 'Add aws:SourceArn or aws:SourceAccount.', n);
      }
    }
  }

  // Privilege escalation across the whole policy.
  if (!hasStar && type === 'identity') {
    const esc = ESCALATION.filter(a => allow.some(s => grants(s, a)));
    if (esc.length) add('high', 'Can escalate its own privileges', `The policy allows ${joinList(esc, 5)} — enough to grant itself (or another user) more permissions.`, 'Remove these, or scope Resource to specific users/roles and add a permissions boundary.');
    if (allow.some(s => grants(s, 'iam:PassRole'))) {
      const pair = PASSROLE_PAIRS.filter(a => allow.some(s => grants(s, a)));
      if (pair.length) add('high', 'PassRole + compute = run code as another role', `iam:PassRole together with ${joinList(pair)} lets the holder run code with a more powerful role's permissions.`, 'Restrict PassRole to the exact roles and add iam:PassedToService.');
    }
  }

  if (type === 's3' && !statements.some(s => s.effect === 'Deny' && s.conditions.some(c => c.key.toLowerCase() === 'aws:securetransport' && c.values[0] === 'false')))
    add('info', 'No HTTPS-only rule', 'The bucket policy does not deny plain-HTTP requests.', 'Add a Deny for "s3:*" when "Bool": { "aws:SecureTransport": "false" }.');

  // Duplicates.
  const seen = new Map<string, number>();
  const sids = new Map<string, number>();
  for (const s of statements) {
    const r = isObj(s.raw) ? { ...s.raw } : s.raw;
    if (isObj(r)) delete r['Sid'];
    const key = JSON.stringify(r);
    if (seen.has(key)) add('low', 'Duplicate statement', `Statement ${s.index} repeats statement ${seen.get(key)}.`, 'Remove one of them.', s.index);
    else seen.set(key, s.index);
    if (s.sid) {
      if (sids.has(s.sid)) add('low', 'Duplicate Sid', `Statements ${sids.get(s.sid)} and ${s.index} share Sid “${s.sid}”; some services reject this.`, undefined, s.index);
      else sids.set(s.sid, s.index);
    }
  }

  findings.sort((a, b) => SEV_ORDER.indexOf(a.sev) - SEV_ORDER.indexOf(b.sev) || (a.stmt ?? 0) - (b.stmt ?? 0));
  return { type, version, statements, findings, score: score(findings) };
}

export function score(findings: Finding[]): number {
  const w: Record<Severity, number> = { high: 25, medium: 10, low: 3, info: 0 };
  return Math.max(0, 100 - findings.reduce((s, f) => s + w[f.sev], 0));
}

export function counts(findings: Finding[]): Record<Severity, number> {
  const c = { high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) c[f.sev]++;
  return c;
}
