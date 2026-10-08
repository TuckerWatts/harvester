// Network side: DNS over HTTPS (Cloudflare, falling back to Google), a TLS handshake on port 443,
// and RDAP via the IANA bootstrap (falling back to rdap.org). Results go through the pure parsers in checks.ts.
import tls from 'node:tls';
import { TargetError } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';
import {
    answers,
    emptyRegistration,
    emptySsl,
    hasDkimKey,
    maskEmails,
    parseBootstrap,
    parseDmarc,
    parseMx,
    parseRdap,
    parseSpf,
    rdapBaseFor,
    stripDot,
    type Dns,
    type DohResponse,
    type Email,
    type RdapDomain,
    type Registration,
    type RRType,
    type Ssl,
} from './checks.js';

export type Reason = 'invalid_input' | 'not_found' | 'rate_limited' | 'network_error';

const DOH = [
    (name: string, type: string) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
    (name: string, type: string) => `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`,
];

/** Common DKIM selectors (Google Workspace, Microsoft 365, generic, Mailchimp/Mandrill, cPanel). Absence proves nothing. */
export const DKIM_SELECTORS = ['google', 'selector1', 'selector2', 'k1', 'default'];

export class Doh {
    constructor(private readonly http: PoliteClient) {}

    async query(name: string, type: RRType): Promise<DohResponse> {
        let last = '';
        for (const url of DOH) {
            try {
                const res = await this.http.get(url(name, type), 'application/dns-json');
                if (!res.ok) {
                    await res.body?.cancel();
                    last = `HTTP ${res.status}`;
                    continue;
                }
                const body = (await res.json()) as DohResponse;
                // SERVFAIL from one resolver: ask the other.
                if (body.Status === 2) {
                    last = 'SERVFAIL';
                    continue;
                }
                return body;
            } catch (err) {
                last = (err as Error).message;
            }
        }
        throw new TargetError<Reason>('network_error', `DNS lookup ${type} ${name} failed on both resolvers (${last}).`);
    }

    async records(name: string, type: RRType): Promise<string[]> {
        return answers(await this.query(name, type), type);
    }
}

export async function checkDns(doh: Doh, domain: string): Promise<{ dns: Dns; exists: boolean }> {
    const [a, aaaa, mx, ns, txt, caa] = await Promise.all([
        doh.query(domain, 'A'),
        doh.query(domain, 'AAAA'),
        doh.query(domain, 'MX'),
        doh.query(domain, 'NS'),
        doh.query(domain, 'TXT'),
        doh.query(domain, 'CAA'),
    ]);
    const dns: Dns = {
        a: answers(a, 'A'),
        aaaa: answers(aaaa, 'AAAA'),
        mx: parseMx(answers(mx, 'MX')),
        ns: answers(ns, 'NS').map(stripDot).sort(),
        // TXT is free-form; mask any mailbox names so no individual's address is returned.
        txt: answers(txt, 'TXT').map(maskEmails),
        caa: answers(caa, 'CAA'),
        dnssec: !!ns.AD,
    };
    // NXDOMAIN on NS means the domain isn't delegated at all.
    return { dns, exists: ns.Status !== 3 };
}

export async function checkEmail(doh: Doh, domain: string, dns: Dns): Promise<Email> {
    const [dmarcTxt, ...dkim] = await Promise.all([
        doh.records(`_dmarc.${domain}`, 'TXT'),
        ...DKIM_SELECTORS.map((s) => doh.records(`${s}._domainkey.${domain}`, 'TXT')),
    ]);
    return {
        mxPresent: dns.mx.some((m) => m.host !== ''),
        spf: parseSpf(dns.txt),
        dmarc: parseDmarc(dmarcTxt),
        dkimSelectorsFound: DKIM_SELECTORS.filter((_, i) => hasDkimKey(dkim[i] ?? [])),
    };
}

// ---------- SSL ----------

const DAY = 86_400_000;

function handshake(host: string, timeoutMs: number, now: number): Promise<Ssl> {
    return new Promise((resolve) => {
        let done = false;
        const finish = (r: Ssl) => {
            if (done) return;
            done = true;
            socket.destroy();
            resolve(r);
        };
        // rejectUnauthorized: false so we can report on bad certificates instead of just failing.
        const socket = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] }, () => {
            const cert = socket.getPeerCertificate();
            if (!cert || !cert.valid_to) return finish({ ...emptySsl('no_certificate'), host });
            const validTo = new Date(cert.valid_to).toISOString();
            const names = (cert.subjectaltname ?? '')
                .split(',')
                .map((s) => s.trim())
                .filter((s) => s.startsWith('DNS:'))
                .map((s) => s.slice(4).toLowerCase());
            const flat = (v: unknown) => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : null);
            finish({
                host,
                httpsAvailable: true,
                error: null,
                issuer: flat(cert.issuer?.O) ?? flat(cert.issuer?.CN),
                subject: flat(cert.subject?.CN),
                validFrom: new Date(cert.valid_from).toISOString(),
                validTo,
                daysUntilExpiry: Math.floor((Date.parse(validTo) - now) / DAY),
                coversHost: tls.checkServerIdentity(host, cert) === undefined,
                trusted: socket.authorized,
                trustError: socket.authorizationError ? String(socket.authorizationError) : null,
                protocol: socket.getProtocol(),
                subjectAltNames: names.slice(0, 50),
            });
        });
        socket.setTimeout(timeoutMs, () => finish({ ...emptySsl('timeout'), host }));
        socket.on('error', (err: NodeJS.ErrnoException) => finish({ ...emptySsl(err.code ?? err.message), host }));
    });
}

/** Reads the certificate on <domain>:443, or on www.<domain> when the bare domain has no HTTPS. */
export async function checkSsl(domain: string, dns: Dns, timeoutMs = 10_000, now = Date.now()): Promise<Ssl> {
    const first = dns.a.length || dns.aaaa.length ? await handshake(domain, timeoutMs, now) : { ...emptySsl('no_address'), host: domain };
    if (first.httpsAvailable) return first;
    const www = await handshake(`www.${domain}`, timeoutMs, now);
    return www.httpsAvailable ? www : first;
}

// ---------- RDAP ----------

export class Rdap {
    private bootstrap?: Promise<Map<string, string> | null>;

    constructor(private readonly http: PoliteClient, private readonly log: (m: string) => void = () => {}) {}

    private loadBootstrap(): Promise<Map<string, string> | null> {
        this.bootstrap ??= this.http
            .get('https://data.iana.org/rdap/dns.json')
            .then(async (res) => (res.ok ? parseBootstrap(await res.json()) : (await res.body?.cancel(), null)))
            .catch(() => null)
            .then((m) => {
                if (!m) this.log('IANA RDAP bootstrap unavailable; falling back to rdap.org.');
                return m;
            });
        return this.bootstrap;
    }

    async lookup(domain: string): Promise<Registration> {
        const map = await this.loadBootstrap();
        let url: string;
        if (map) {
            const base = rdapBaseFor(domain, map);
            if (!base) return emptyRegistration('unsupported_tld');
            url = `${base}domain/${domain}`;
        } else url = `https://rdap.org/domain/${domain}`;

        let res: Response;
        try {
            res = await this.http.get(url, 'application/rdap+json, application/json');
        } catch (err) {
            // Rate limiting that outlasts our retries fails the whole domain (free error row), so nothing partial is charged.
            if (err instanceof TargetError && err.reason === 'rate_limited') throw err;
            return emptyRegistration('error', url);
        }
        const finalUrl = res.url || url;
        if (res.status === 404) {
            await res.body?.cancel();
            // rdap.org answers 404 itself when it knows no RDAP server for the TLD.
            return emptyRegistration(new URL(finalUrl).hostname === 'rdap.org' ? 'unsupported_tld' : 'not_found', finalUrl);
        }
        if (!res.ok) {
            await res.body?.cancel();
            return emptyRegistration('error', finalUrl);
        }
        try {
            return parseRdap((await res.json()) as RdapDomain, finalUrl);
        } catch {
            return emptyRegistration('error', finalUrl);
        }
    }
}
