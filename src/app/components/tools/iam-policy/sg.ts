/**
 * Security-group rule review: parses `aws ec2 describe-security-groups`, `describe-security-group-rules`
 * or simple lines ("tcp 22 0.0.0.0/0") and flags rules open to the internet on sensitive ports.
 */
import { Finding, Severity, SEV_ORDER, score } from './policy';

export interface Rule {
  group: string;
  dir: 'Inbound' | 'Outbound';
  protocol: string;     // tcp | udp | icmp | all | number
  from: number | null;  // null = all ports
  to: number | null;
  source: string;
  description: string;
  sev?: Severity;
  note: string;
}

export interface SgAnalysis { rules: Rule[]; findings: Finding[]; score: number; groups: number }

const PORTS: Array<[number, number, string]> = [
  [22, 22, 'SSH'], [3389, 3389, 'RDP (Windows remote desktop)'], [3306, 3306, 'MySQL / Aurora'], [5432, 5432, 'PostgreSQL'],
  [1433, 1433, 'SQL Server'], [1521, 1521, 'Oracle DB'], [27017, 27019, 'MongoDB'], [6379, 6379, 'Redis'], [9200, 9300, 'Elasticsearch / OpenSearch'],
  [11211, 11211, 'Memcached'], [2375, 2376, 'Docker API'], [5601, 5601, 'Kibana'], [8080, 8080, 'HTTP admin / Tomcat'], [8443, 8443, 'HTTPS admin'],
  [5672, 5672, 'RabbitMQ'], [15672, 15672, 'RabbitMQ admin'], [9092, 9092, 'Kafka'], [2181, 2181, 'ZooKeeper'], [5900, 5900, 'VNC'],
  [23, 23, 'Telnet'], [21, 21, 'FTP'], [445, 445, 'SMB'], [135, 139, 'Windows RPC / NetBIOS'], [9000, 9000, 'Admin consoles (SonarQube, MinIO…)'],
];
const WEB: Array<[number, string]> = [[80, 'HTTP'], [443, 'HTTPS']];

const isOpen = (src: string) => src === '0.0.0.0/0' || src === '::/0';

function portServices(from: number | null, to: number | null): string[] {
  if (from === null || to === null) return ['every port'];
  return PORTS.filter(([a, b]) => a <= to && b >= from).map(p => p[2]);
}

export function portText(r: Pick<Rule, 'protocol' | 'from' | 'to'>): string {
  if (r.protocol === 'all') return 'all traffic';
  if (r.protocol === 'icmp' || r.protocol === 'icmpv6') return r.protocol.toUpperCase();
  if (r.from === null || r.to === null || (r.from === 0 && r.to === 65535)) return `${r.protocol} all ports`;
  return `${r.protocol} ${r.from === r.to ? r.from : `${r.from}–${r.to}`}`;
}

function serviceText(r: Rule): string {
  if (r.protocol === 'all') return 'everything';
  const s = portServices(r.from, r.to);
  if (s.length) return s.join(', ');
  return WEB.find(([p]) => p === r.from && p === r.to)?.[1] ?? '';
}

function proto(p: unknown): string {
  const s = String(p ?? '').toLowerCase();
  return s === '-1' || s === 'all' || s === '' ? 'all' : s === '6' ? 'tcp' : s === '17' ? 'udp' : s === '1' ? 'icmp' : s === '58' ? 'icmpv6' : s;
}

function port(v: unknown, protocol: string): number | null {
  if (protocol === 'all' || v === undefined || v === null || v === -1) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

type O = Record<string, unknown>;
const list = (v: unknown): O[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') as O[] : []);

function fromPermissions(group: string, dir: Rule['dir'], perms: O[]): Rule[] {
  const out: Rule[] = [];
  for (const p of perms) {
    const protocol = proto(p['IpProtocol']);
    const from = port(p['FromPort'], protocol), to = port(p['ToPort'], protocol);
    const base = { group, dir, protocol, from, to, note: '' };
    for (const r of list(p['IpRanges'])) out.push({ ...base, source: String(r['CidrIp']), description: String(r['Description'] ?? '') });
    for (const r of list(p['Ipv6Ranges'])) out.push({ ...base, source: String(r['CidrIpv6']), description: String(r['Description'] ?? '') });
    for (const r of list(p['UserIdGroupPairs'])) out.push({ ...base, source: `security group ${r['GroupId'] ?? r['GroupName']}`, description: String(r['Description'] ?? '') });
    for (const r of list(p['PrefixListIds'])) out.push({ ...base, source: `prefix list ${r['PrefixListId']}`, description: String(r['Description'] ?? '') });
  }
  return out;
}

/** Rules from describe-security-groups / describe-security-group-rules JSON, or null if the JSON is neither. */
export function rulesFromJson(v: unknown): { rules: Rule[]; groups: number } | null {
  const o = v as O;
  if (!o || typeof o !== 'object') return null;
  if (Array.isArray(o['SecurityGroupRules'])) {
    const rules = list(o['SecurityGroupRules']).map(r => {
      const protocol = proto(r['IpProtocol']);
      const ref = r['ReferencedGroupInfo'] as O | undefined;
      return {
        group: String(r['GroupId'] ?? ''), dir: r['IsEgress'] ? 'Outbound' : 'Inbound', protocol,
        from: port(r['FromPort'], protocol), to: port(r['ToPort'], protocol),
        source: String(r['CidrIpv4'] ?? r['CidrIpv6'] ?? (ref ? `security group ${ref['GroupId']}` : r['PrefixListId'] ? `prefix list ${r['PrefixListId']}` : '')),
        description: String(r['Description'] ?? ''), note: '',
      } as Rule;
    });
    return { rules, groups: new Set(rules.map(r => r.group)).size };
  }
  const groups = Array.isArray(o['SecurityGroups']) ? list(o['SecurityGroups']) : 'IpPermissions' in o ? [o] : Array.isArray(v) && v.length && v.every(x => x && typeof x === 'object' && 'IpProtocol' in x) ? [{ IpPermissions: v }] : null;
  if (!groups) return null;
  const rules = groups.flatMap(g => {
    const name = [g['GroupName'], g['GroupId']].filter(Boolean).join(' · ') || 'security group';
    return [...fromPermissions(name, 'Inbound', list(g['IpPermissions'])), ...fromPermissions(name, 'Outbound', list(g['IpPermissionsEgress']))];
  });
  return { rules, groups: groups.length };
}

const LINE = /^\s*(?:(inbound|ingress|in|outbound|egress|out)\s+)?(tcp|udp|icmp|all|-1|any)\s+(\d+(?:\s*-\s*\d+)?|all|any|\*)?\s*([0-9a-f:.]+\/\d+|sg-[0-9a-f]+)\s*(.*)$/i;

/** Simple lines: "tcp 22 0.0.0.0/0", "inbound tcp 8000-9000 10.0.0.0/16 app", "all all 0.0.0.0/0". */
export function rulesFromLines(text: string): Rule[] | null {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (!lines.length) return null;
  const out: Rule[] = [];
  for (const l of lines) {
    const m = LINE.exec(l.replace(/[,|\t]+/g, ' '));
    if (!m) return null;
    const protocol = proto(m[2].toLowerCase() === 'any' ? 'all' : m[2]);
    let from: number | null = null, to: number | null = null;
    if (m[3] && !/^(all|any|\*)$/i.test(m[3]) && protocol !== 'all') {
      const [a, b] = m[3].split('-').map(x => Number(x.trim()));
      from = a; to = b ?? a;
    }
    out.push({ group: '', dir: /^(out|egress)/i.test(m[1] ?? '') ? 'Outbound' : 'Inbound', protocol, from, to, source: m[4].startsWith('sg-') ? `security group ${m[4]}` : m[4], description: m[5].trim(), note: '' });
  }
  return out;
}

function prefixLen(cidr: string): number | null {
  const m = /\/(\d+)$/.exec(cidr);
  return m ? Number(m[1]) : null;
}

const isPrivate = (cidr: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd])/i.test(cidr);

export function analyzeRules(rules: Rule[], groups: number): SgAnalysis {
  const findings: Finding[] = [];
  const out = rules.map(r => ({ ...r }));
  for (const r of out) {
    const where = `${r.group ? `${r.group}: ` : ''}${r.dir.toLowerCase()} ${portText(r)} from ${r.source}`;
    const set = (sev: Severity, note: string, title: string, fix?: string) => {
      if (!r.sev || SEV_ORDER.indexOf(sev) < SEV_ORDER.indexOf(r.sev)) { r.sev = sev; r.note = note; }
      findings.push({ sev, title, detail: `${where}${r.description ? ` (“${r.description}”)` : ''}${note.toLowerCase() === title.toLowerCase() ? '' : ` — ${note}`}`, fix });
    };
    const svc = serviceText(r);
    const allPorts = r.protocol === 'all' || r.from === null || (r.from === 0 && r.to === 65535);
    const span = r.from !== null && r.to !== null ? r.to - r.from : 65535;
    if (r.dir === 'Outbound') {
      if (isOpen(r.source) && r.protocol === 'all') { r.sev = 'info'; r.note = 'Allows all outbound traffic (the AWS default)'; findings.push({ sev: 'info', title: 'All outbound traffic allowed', detail: `${where} — the default; fine for most apps.`, fix: 'Restrict egress only if the workload must not reach the internet.' }); }
      else if (svc && !r.note) r.note = svc;
      continue;
    }
    if (isOpen(r.source)) {
      const sensitive = portServices(r.from, r.to).filter(s => s !== 'every port');
      if (r.protocol.startsWith('icmp')) set('low', 'Lets anyone ping this server', 'Ping open to the internet', 'Fine for most servers. Remove it if you don\'t need ping.');
      else if (allPorts) set('high', 'Every port is open to the internet', 'All ports open to the internet', 'Allow only the ports the service listens on, from known sources.');
      else if (sensitive.length) set('high', `${sensitive.join(', ')} open to the internet`, `${sensitive[0]} open to the internet`, /SSH|RDP/.test(sensitive.join()) ? 'Use SSM Session Manager or a VPN / bastion with your office IP instead.' : 'Databases and admin ports should only accept traffic from app security groups or private ranges.');
      else if (span >= 100) set('high', `${span + 1} ports open to the internet`, 'Wide port range open to the internet', 'Open only the specific ports needed.');
      else if (WEB.some(([p]) => r.from! <= p && r.to! >= p) && span < 2) { r.sev = 'info'; r.note = `Public ${svc || 'web'} — expected for a load balancer or CloudFront origin`; findings.push({ sev: 'info', title: 'Public web port', detail: `${where} — expected for a load balancer; app servers behind it should only accept traffic from the load balancer's security group.` }); }
      else set('medium', `Port ${portText(r)} open to the internet`, 'Port open to the internet', 'Restrict the source to known IP ranges or security groups.');
      continue;
    }
    const len = prefixLen(r.source);
    if (len !== null && /\./.test(r.source) && len <= 16) {
      if (isPrivate(r.source)) set('low', `Allows a whole private range (/${len})${svc ? ` — ${svc}` : ''}`, 'Wide private range', 'Prefer referencing the app\'s security group instead of a CIDR.');
      else set('medium', `Allows ${2 ** (32 - len)} public addresses (/${len})${svc ? ` — ${svc}` : ''}`, 'Very wide public range', 'Narrow the CIDR to the exact office / partner IPs.');
    } else if (allPorts && !r.source.startsWith('security group') ) set('low', 'All ports allowed from this source', 'All ports from one source', 'Allow only the needed ports.');
    else if (!r.note) r.note = svc;
  }
  findings.sort((a, b) => SEV_ORDER.indexOf(a.sev) - SEV_ORDER.indexOf(b.sev));
  return { rules: out, findings, score: score(findings), groups };
}
