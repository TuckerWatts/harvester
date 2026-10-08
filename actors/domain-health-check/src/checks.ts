// Pure parsing and scoring: domain normalization, DoH answers, SPF, DMARC, RDAP, score and issues.
// No network here, so everything is unit-tested from fixtures.
import { getDomain } from 'tldts';

// ---------- input ----------

/** Turns a domain, host or URL into its registrable domain (e.g. "https://www.shop.bbc.co.uk/x" -> "bbc.co.uk"). Null if it has none. */
export function normalizeDomain(raw: string): string | null {
    const s = raw.trim().toLowerCase();
    if (!s) return null;
    const host = s.includes('://') ? safeHost(s) : (s.split(/[/?#]/)[0] ?? '').replace(/:\d+$/, '');
    if (!host) return null;
    const d = getDomain(host.replace(/\.$/, ''));
    return d && /^[a-z0-9.-]+$/.test(d) ? d : null;
}

function safeHost(url: string): string | null {
    try {
        return new URL(url).hostname;
    } catch {
        return null;
    }
}

// ---------- DNS over HTTPS (JSON) ----------

export const RR = { A: 1, NS: 2, CNAME: 5, MX: 15, TXT: 16, AAAA: 28, CAA: 257 } as const;
export type RRType = keyof typeof RR;

export interface DohAnswer {
    name: string;
    type: number;
    data: string;
}
export interface DohResponse {
    Status: number;
    AD?: boolean;
    Answer?: DohAnswer[];
}

/** Record data of the asked type only (CNAME hops are dropped). TXT strings are unquoted and joined. */
export function answers(res: DohResponse, type: RRType): string[] {
    const code = RR[type];
    return (res.Answer ?? []).filter((a) => a.type === code).map((a) => (type === 'TXT' ? unquoteTxt(a.data) : a.data));
}

/** Cloudflare quotes TXT strings (and splits long ones into several); Google does not. */
export function unquoteTxt(data: string): string {
    const s = data.trim();
    if (!s.startsWith('"')) return s;
    const parts = [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? '').replace(/\\(.)/g, '$1'));
    return parts.join('');
}

export const stripDot = (h: string) => h.replace(/\.$/, '').toLowerCase();

export interface Mx {
    priority: number;
    host: string;
}
export function parseMx(data: string[]): Mx[] {
    return data
        .map((d) => {
            const [p, h] = d.trim().split(/\s+/);
            return { priority: Number(p), host: stripDot(h ?? '') };
        })
        .filter((m) => Number.isFinite(m.priority) && m.host !== '')
        .sort((a, b) => a.priority - b.priority || a.host.localeCompare(b.host));
}

// ---------- SPF ----------

export type SpfAll = '+all' | '-all' | '~all' | '?all';
export interface Spf {
    record: string | null;
    /** More than one v=spf1 record is a permanent error for receivers. */
    multipleRecords: boolean;
    /** The "all" qualifier, or null when the record has none (no all, or delegated via redirect=). */
    all: SpfAll | null;
    /** "fail" for -all, "softfail" ~all, "neutral" ?all, "pass" +all. */
    policy: 'fail' | 'softfail' | 'neutral' | 'pass' | null;
    redirect: string | null;
    includes: string[];
    /** Top-level mechanisms that cost a DNS lookup (include, a, mx, ptr, exists, redirect). Nested includes are not followed. */
    lookupCount: number;
}

const SPF_POLICY = { '-all': 'fail', '~all': 'softfail', '?all': 'neutral', '+all': 'pass' } as const;

export function parseSpf(txt: string[]): Spf {
    const records = txt.filter((t) => /^v=spf1(\s|$)/i.test(t.trim()));
    const record = records[0]?.trim() ?? null;
    const out: Spf = { record, multipleRecords: records.length > 1, all: null, policy: null, redirect: null, includes: [], lookupCount: 0 };
    if (!record) return out;
    for (const term of record.split(/\s+/).slice(1)) {
        const t = term.toLowerCase();
        const m = /^([+\-~?]?)([a-z0-9]+)(?:[:=](.*))?$/.exec(t);
        if (!m) continue;
        const [, q = '', mech = '', arg] = m;
        if (mech === 'all') out.all = `${q || '+'}all` as SpfAll;
        else if (mech === 'redirect') {
            out.redirect = arg ?? null;
            out.lookupCount++;
        } else if (mech === 'include') {
            if (arg) out.includes.push(arg);
            out.lookupCount++;
        } else if (['a', 'mx', 'ptr', 'exists'].includes(mech)) out.lookupCount++;
    }
    out.policy = out.all ? SPF_POLICY[out.all] : null;
    return out;
}

// ---------- DMARC ----------

export type DmarcPolicy = 'none' | 'quarantine' | 'reject';
export interface Dmarc {
    /** The record with report mailbox names masked ("mailto:*@example.com"), so no individual's address is returned. */
    record: string | null;
    multipleRecords: boolean;
    policy: DmarcPolicy | null;
    subdomainPolicy: DmarcPolicy | null;
    pct: number | null;
    /** Aggregate reports requested (rua= present). The addresses themselves are not returned. */
    hasRua: boolean;
    hasRuf: boolean;
    /** Domains that receive aggregate reports, e.g. a DMARC vendor. */
    ruaDomains: string[];
}

const maskMailboxes = (r: string) => r.replace(/mailto:[^@,;\s]+@/gi, 'mailto:*@');

export function parseDmarc(txt: string[]): Dmarc {
    const records = txt.filter((t) => /^v=DMARC1\s*(;|$)/i.test(t.trim()));
    const raw = records[0]?.trim() ?? null;
    const out: Dmarc = { record: raw && maskMailboxes(raw), multipleRecords: records.length > 1, policy: null, subdomainPolicy: null, pct: null, hasRua: false, hasRuf: false, ruaDomains: [] };
    if (!raw) return out;
    const record = raw;
    const tags = new Map<string, string>();
    for (const part of record.split(';')) {
        const i = part.indexOf('=');
        if (i > 0) tags.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
    }
    const pol = (v?: string): DmarcPolicy | null => (v && ['none', 'quarantine', 'reject'].includes(v.toLowerCase()) ? (v.toLowerCase() as DmarcPolicy) : null);
    out.policy = pol(tags.get('p'));
    out.subdomainPolicy = pol(tags.get('sp'));
    const pct = Number(tags.get('pct'));
    out.pct = tags.has('pct') && Number.isFinite(pct) ? pct : null;
    out.hasRua = !!tags.get('rua');
    out.hasRuf = !!tags.get('ruf');
    out.ruaDomains = [...new Set([...(tags.get('rua') ?? '').matchAll(/mailto:[^@,;\s]+@([^,;!\s]+)/gi)].map((m) => (m[1] ?? '').toLowerCase()))];
    return out;
}

// ---------- RDAP ----------

export interface Registration {
    /** "ok", "unsupported_tld" (registry offers no RDAP, e.g. .de, .io), "not_found" (registry has no such domain), "error", or "skipped" (checkRegistration off). */
    lookup: 'ok' | 'unsupported_tld' | 'not_found' | 'error' | 'skipped';
    registrar: string | null;
    registrarIanaId: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    expiresAt: string | null;
    domainAgeDays: number | null;
    daysUntilExpiry: number | null;
    status: string[];
    rdapUrl: string | null;
}

export const emptyRegistration = (lookup: Registration['lookup'], rdapUrl: string | null = null): Registration => ({
    lookup,
    registrar: null,
    registrarIanaId: null,
    createdAt: null,
    updatedAt: null,
    expiresAt: null,
    domainAgeDays: null,
    daysUntilExpiry: null,
    status: [],
    rdapUrl,
});

interface RdapEntity {
    roles?: string[];
    vcardArray?: [string, [string, unknown, string, unknown][]];
    publicIds?: { type?: string; identifier?: string }[];
}
export interface RdapDomain {
    events?: { eventAction?: string; eventDate?: string }[];
    status?: string[];
    entities?: RdapEntity[];
}

const DAY = 86_400_000;
const isoOrNull = (s?: string) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null);

/**
 * Keeps only the registrar's name and IANA id, the lifecycle dates and the status codes.
 * Registrant, admin, tech, billing and abuse contacts (and any other entity) are dropped on purpose: no personal data.
 */
export function parseRdap(doc: RdapDomain, rdapUrl: string | null, now = Date.now()): Registration {
    const ev = (action: string) => isoOrNull(doc.events?.find((e) => e.eventAction?.toLowerCase() === action)?.eventDate);
    const createdAt = ev('registration');
    const expiresAt = ev('expiration');
    const updatedAt = ev('last changed');
    const registrar = (doc.entities ?? []).find((e) => e.roles?.includes('registrar'));
    const fn = registrar?.vcardArray?.[1]?.find((p) => p[0] === 'fn')?.[3];
    const ianaId = registrar?.publicIds?.find((p) => /iana/i.test(p.type ?? ''))?.identifier ?? null;
    return {
        lookup: 'ok',
        registrar: typeof fn === 'string' && fn.trim() ? fn.trim() : null,
        registrarIanaId: ianaId,
        createdAt,
        updatedAt,
        expiresAt,
        domainAgeDays: createdAt ? Math.floor((now - Date.parse(createdAt)) / DAY) : null,
        daysUntilExpiry: expiresAt ? Math.floor((Date.parse(expiresAt) - now) / DAY) : null,
        status: (doc.status ?? []).map((s) => s.toLowerCase()),
        rdapUrl,
    };
}

/** IANA RDAP bootstrap (https://data.iana.org/rdap/dns.json) as a TLD -> base URL map. */
export function parseBootstrap(doc: { services?: [string[], string[]][] }): Map<string, string> {
    const map = new Map<string, string>();
    for (const [tlds, urls] of doc.services ?? []) {
        const url = urls.find((u) => u.startsWith('https://')) ?? urls[0];
        if (!url) continue;
        for (const t of tlds) map.set(t.toLowerCase(), url.endsWith('/') ? url : `${url}/`);
    }
    return map;
}

/** Longest matching suffix wins, so "co.uk" style entries beat "uk" if a registry lists them. */
export function rdapBaseFor(domain: string, map: Map<string, string>): string | null {
    const labels = domain.split('.');
    for (let i = 1; i < labels.length; i++) {
        const base = map.get(labels.slice(i).join('.'));
        if (base) return base;
    }
    return null;
}

// ---------- SSL ----------

export interface Ssl {
    /** Host the certificate was read from: the domain, or www.<domain> if the bare domain has no HTTPS. */
    host: string | null;
    httpsAvailable: boolean;
    /** Why no certificate could be read, e.g. "ECONNREFUSED", "timeout". Null when one was read. */
    error: string | null;
    issuer: string | null;
    subject: string | null;
    validFrom: string | null;
    validTo: string | null;
    daysUntilExpiry: number | null;
    /** The certificate's names cover `host`. */
    coversHost: boolean | null;
    /** Chain is trusted by Node's CA store. */
    trusted: boolean | null;
    trustError: string | null;
    protocol: string | null;
    subjectAltNames: string[];
}

export const emptySsl = (error: string | null): Ssl => ({
    host: null,
    httpsAvailable: false,
    error,
    issuer: null,
    subject: null,
    validFrom: null,
    validTo: null,
    daysUntilExpiry: null,
    coversHost: null,
    trusted: null,
    trustError: null,
    protocol: null,
    subjectAltNames: [],
});

// ---------- score ----------

export interface Email {
    mxPresent: boolean;
    spf: Spf;
    dmarc: Dmarc;
    dkimSelectorsFound: string[];
}
export interface Dns {
    a: string[];
    aaaa: string[];
    mx: Mx[];
    ns: string[];
    txt: string[];
    caa: string[];
    /** Resolver validated the answer with DNSSEC (AD flag). */
    dnssec: boolean;
}

export interface Issue {
    severity: 'high' | 'medium' | 'low';
    message: string;
    penalty: number;
}

/** Each finding costs points from 100. Returns the issues in order of severity. */
export function assess(dns: Dns, email: Email, ssl: Ssl, reg: Registration): { score: number; grade: string; issues: Issue[] } {
    const issues: Issue[] = [];
    const add = (severity: Issue['severity'], penalty: number, message: string) => issues.push({ severity, penalty, message });

    // DNS
    if (dns.a.length === 0 && dns.aaaa.length === 0) add('medium', 5, 'No A or AAAA record on the bare domain');
    if (dns.ns.length === 1) add('medium', 5, 'Only one name server');
    if (dns.caa.length === 0) add('low', 2, 'No CAA record (any certificate authority may issue certificates)');
    if (!dns.dnssec) add('low', 3, 'DNSSEC not enabled');

    // Email
    if (!email.mxPresent) add('low', 2, 'No MX record (domain does not receive email)');
    const { spf, dmarc } = email;
    if (!spf.record) add('high', 15, 'No SPF record');
    else {
        if (spf.multipleRecords) add('high', 15, 'Multiple SPF records (receivers treat this as an error)');
        if (spf.all === '+all') add('high', 20, 'SPF uses +all (anyone may send as this domain)');
        else if (spf.all === '?all') add('medium', 8, 'SPF uses ?all (neutral, no protection)');
        else if (spf.all === '~all') add('low', 2, 'SPF uses ~all (softfail) instead of -all');
        else if (!spf.all && !spf.redirect) add('medium', 5, 'SPF record has no "all" mechanism');
        if (spf.lookupCount > 10) add('high', 10, `SPF needs ${spf.lookupCount} DNS lookups at the top level (limit is 10)`);
    }
    if (!dmarc.record) add('high', 15, 'No DMARC record');
    else {
        if (dmarc.multipleRecords) add('high', 10, 'Multiple DMARC records (receivers ignore DMARC)');
        if (!dmarc.policy) add('high', 12, 'DMARC record has no valid p= policy');
        else if (dmarc.policy === 'none') add('medium', 8, 'DMARC policy is p=none (monitoring only)');
        if (dmarc.policy && dmarc.policy !== 'none' && dmarc.pct !== null && dmarc.pct < 100) add('low', 3, `DMARC applies to only ${dmarc.pct}% of mail`);
        if (!dmarc.hasRua) add('low', 2, 'DMARC has no rua= address for aggregate reports');
    }

    // SSL
    if (!ssl.httpsAvailable) add('high', 20, `No HTTPS on ${ssl.host ?? 'the domain or www'}${ssl.error ? ` (${ssl.error})` : ''}`);
    else {
        if (ssl.daysUntilExpiry !== null && ssl.daysUntilExpiry < 0) add('high', 30, `SSL certificate expired ${-ssl.daysUntilExpiry} days ago`);
        else if (ssl.daysUntilExpiry !== null && ssl.daysUntilExpiry <= 14) add('high', 15, `SSL certificate expires in ${ssl.daysUntilExpiry} days`);
        else if (ssl.daysUntilExpiry !== null && ssl.daysUntilExpiry <= 30) add('medium', 5, `SSL certificate expires in ${ssl.daysUntilExpiry} days`);
        if (ssl.coversHost === false) add('high', 20, `SSL certificate does not cover ${ssl.host}`);
        if (ssl.trusted === false && !(ssl.daysUntilExpiry !== null && ssl.daysUntilExpiry < 0)) add('high', 20, `SSL certificate is not trusted${ssl.trustError ? ` (${ssl.trustError})` : ''}`);
        if (ssl.protocol && /^(SSLv|TLSv1(\.1)?$)/.test(ssl.protocol)) add('medium', 10, `Outdated TLS protocol ${ssl.protocol}`);
    }

    // Registration
    if (reg.daysUntilExpiry !== null && reg.daysUntilExpiry < 0) add('high', 30, `Domain registration expired ${-reg.daysUntilExpiry} days ago`);
    else if (reg.daysUntilExpiry !== null && reg.daysUntilExpiry <= 30) add('high', 15, `Domain registration expires in ${reg.daysUntilExpiry} days`);
    else if (reg.daysUntilExpiry !== null && reg.daysUntilExpiry <= 60) add('low', 3, `Domain registration expires in ${reg.daysUntilExpiry} days`);
    if (reg.domainAgeDays !== null && reg.domainAgeDays < 30) add('medium', 5, `Domain was registered ${reg.domainAgeDays} days ago`);
    if (reg.status.some((s) => /hold|redemption|pending delete/.test(s))) add('high', 20, `Domain status: ${reg.status.filter((s) => /hold|redemption|pending delete/.test(s)).join(', ')}`);

    const order = { high: 0, medium: 1, low: 2 };
    issues.sort((a, b) => order[a.severity] - order[b.severity] || b.penalty - a.penalty);
    const score = Math.max(0, 100 - issues.reduce((s, i) => s + i.penalty, 0));
    const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
    return { score, grade, issues };
}

// ---------- DKIM ----------

/** A published, non-revoked DKIM key: a TXT record with a non-empty p= tag. "p=" alone means the key was revoked. */
export function hasDkimKey(txt: string[]): boolean {
    return txt.some((t) => /(^|;)\s*p=\s*[A-Za-z0-9+/]/.test(t));
}

/** Masks the mailbox part of any email address in free-form TXT data ("jane@example.com" -> "*@example.com"). */
export const maskEmails = (s: string) => s.replace(/[A-Za-z0-9._%+-]+@(?=[A-Za-z0-9-]+\.[A-Za-z0-9.-]+)/g, '*@');
