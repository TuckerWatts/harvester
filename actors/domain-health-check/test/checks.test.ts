import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    answers,
    assess,
    emptyRegistration,
    emptySsl,
    hasDkimKey,
    maskEmails,
    normalizeDomain,
    parseBootstrap,
    parseDmarc,
    parseMx,
    parseRdap,
    parseSpf,
    rdapBaseFor,
    unquoteTxt,
    type Dns,
    type Email,
    type Ssl,
} from '../src/checks.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

describe('normalizeDomain', () => {
    it.each([
        ['example.com', 'example.com'],
        ['  EXAMPLE.com. ', 'example.com'],
        ['https://www.shop.bbc.co.uk/path?x=1', 'bbc.co.uk'],
        ['www.apify.com/store', 'apify.com'],
        ['http://example.com:8080', 'example.com'],
        ['mail.example.com:25', 'example.com'],
    ])('%s -> %s', (raw, want) => expect(normalizeDomain(raw)).toBe(want));

    it.each(['', 'not a domain', 'localhost', '1.2.3.4', 'https://', 'com'])('rejects %j', (raw) => expect(normalizeDomain(raw)).toBeNull());
});

describe('DoH answers', () => {
    it('unquotes Cloudflare TXT and leaves Google TXT alone', () => {
        const cf = answers(fixture('doh-cloudflare-txt.json'), 'TXT');
        const g = answers(fixture('doh-google-txt.json'), 'TXT');
        expect(cf).toContain('v=spf1 include:_spf.google.com ~all');
        expect(g).toContain('v=spf1 include:_spf.google.com ~all');
        expect(cf.every((t) => !t.startsWith('"'))).toBe(true);
    });

    it('joins split TXT strings and unescapes quotes', () => {
        expect(unquoteTxt('"v=spf1 include:a.example " "-all"')).toBe('v=spf1 include:a.example -all');
        expect(unquoteTxt('"say \\"hi\\""')).toBe('say "hi"');
        expect(unquoteTxt('plain')).toBe('plain');
    });

    it('drops CNAME hops', () => {
        const res = { Status: 0, Answer: [{ name: 'a', type: 5, data: 'b.' }, { name: 'b', type: 16, data: '"v=DKIM1; p=MIIB"' }] };
        expect(answers(res, 'TXT')).toEqual(['v=DKIM1; p=MIIB']);
    });

    it('parses and sorts MX', () => {
        expect(parseMx(['20 alt.mx.example.', '10 mx.example.', '0 .', 'junk'])).toEqual([
            { priority: 10, host: 'mx.example' },
            { priority: 20, host: 'alt.mx.example' },
        ]);
    });
});

describe('parseSpf', () => {
    it('reads the all qualifier and policy', () => {
        expect(parseSpf(['v=spf1 include:_spf.google.com -all'])).toMatchObject({ all: '-all', policy: 'fail', includes: ['_spf.google.com'], lookupCount: 1 });
        expect(parseSpf(['v=spf1 mx ~all']).policy).toBe('softfail');
        expect(parseSpf(['v=spf1 ?all']).policy).toBe('neutral');
        expect(parseSpf(['v=spf1 +all']).all).toBe('+all');
        expect(parseSpf(['v=spf1 a mx all']).all).toBe('+all');
    });

    it('ignores non-SPF TXT and flags multiple records', () => {
        const spf = parseSpf(['google-site-verification=x', 'v=spf1 -all', 'v=spf1 ~all']);
        expect(spf.record).toBe('v=spf1 -all');
        expect(spf.multipleRecords).toBe(true);
        expect(parseSpf(['v=spf10 -all', 'hello']).record).toBeNull();
    });

    it('counts top-level DNS lookups and redirect', () => {
        const spf = parseSpf(['v=spf1 a mx ptr exists:%{i}.x.example include:a include:b include:c include:d include:e include:f include:g redirect=_spf.example']);
        expect(spf.lookupCount).toBe(12);
        expect(spf.redirect).toBe('_spf.example');
        expect(spf.all).toBeNull();
    });
});

describe('parseDmarc', () => {
    it('parses policy, subdomain policy, pct and report tags', () => {
        expect(parseDmarc(['v=DMARC1; p=reject; sp=quarantine; pct=50; rua=mailto:d@example.com'])).toMatchObject({
            policy: 'reject',
            subdomainPolicy: 'quarantine',
            pct: 50,
            hasRua: true,
            hasRuf: false,
            multipleRecords: false,
            ruaDomains: ['example.com'],
        });
    });

    it('masks report mailbox names but keeps their domains', () => {
        const d = parseDmarc(['v=DMARC1; p=quarantine; rua=mailto:jane.doe@example.com,mailto:abc123@rua.dmarcvendor.io!10m; ruf=mailto:x@example.com']);
        expect(d.record).toBe('v=DMARC1; p=quarantine; rua=mailto:*@example.com,mailto:*@rua.dmarcvendor.io!10m; ruf=mailto:*@example.com');
        expect(d.ruaDomains).toEqual(['example.com', 'rua.dmarcvendor.io']);
        expect(JSON.stringify(d)).not.toContain('jane');
    });

    it('handles missing and invalid records', () => {
        expect(parseDmarc([])).toMatchObject({ record: null, policy: null, hasRua: false });
        expect(parseDmarc(['v=DMARC1; p=bogus']).policy).toBeNull();
        expect(parseDmarc(['v=DMARC1;p=NONE']).policy).toBe('none');
        expect(parseDmarc(['v=DMARC1; p=none', 'v=DMARC1; p=reject']).multipleRecords).toBe(true);
    });
});

describe('maskEmails', () => {
    it('masks mailbox names in free-form TXT', () => {
        expect(maskEmails('contact=jane.doe+dns@example.co.uk verify=abc')).toBe('contact=*@example.co.uk verify=abc');
        expect(maskEmails('v=spf1 include:_spf.google.com -all')).toBe('v=spf1 include:_spf.google.com -all');
    });
});

describe('hasDkimKey', () => {
    it('needs a non-empty p= key', () => {
        expect(hasDkimKey(['v=DKIM1; k=rsa; p=MIIBIjANBg'])).toBe(true);
        expect(hasDkimKey(['v=DKIM1;p=MIIB'])).toBe(true);
        expect(hasDkimKey(['v=DKIM1; p='])).toBe(false);
        expect(hasDkimKey([])).toBe(false);
    });
});

describe('RDAP', () => {
    const now = Date.parse('2026-10-08T00:00:00Z');

    it('keeps registrar and dates, drops every contact entity', () => {
        const doc = fixture('rdap-example-com.json');
        const reg = parseRdap(doc, 'https://rdap.verisign.com/com/v1/domain/example.com', now);
        expect(reg).toMatchObject({
            lookup: 'ok',
            registrar: 'RESERVED-Internet Assigned Numbers Authority',
            registrarIanaId: '376',
            createdAt: '1995-08-14T04:00:00.000Z',
            expiresAt: '2027-08-13T04:00:00.000Z',
        });
        expect(reg.domainAgeDays).toBe(11377);
        expect(reg.daysUntilExpiry).toBe(309);
        expect(reg.status).toContain('client transfer prohibited');
        // The fixture has a registrant with a name, email, phone and address injected; none of it may leak.
        const out = JSON.stringify(reg);
        for (const pii of ['Jane', 'jane@', '555', 'Main St', 'Springfield', 'vcard']) expect(out).not.toContain(pii);
        expect(Object.keys(reg).sort()).toEqual(Object.keys(emptyRegistration('ok')).sort());
    });

    it('returns nulls, not missing fields, for a sparse record', () => {
        const reg = parseRdap({}, null, now);
        expect(reg).toEqual({ ...emptyRegistration('ok') });
    });

    it('maps TLDs to registry RDAP servers from the IANA bootstrap', () => {
        const map = parseBootstrap(fixture('iana-rdap-dns.json'));
        expect(rdapBaseFor('example.com', map)).toBe('https://rdap.verisign.com/com/v1/');
        expect(rdapBaseFor('bbc.co.uk', map)).toMatch(/^https:\/\/rdap\.nominet\.uk\/uk\/$/);
        expect(rdapBaseFor('deno.de', map)).toBeNull();
        expect(rdapBaseFor('x.zz-not-a-tld', map)).toBeNull();
    });
});

describe('assess', () => {
    const dns = (o: Partial<Dns> = {}): Dns => ({ a: ['1.2.3.4'], aaaa: [], mx: [{ priority: 10, host: 'mx.example' }], ns: ['a.ns', 'b.ns'], txt: [], caa: ['0 issue "letsencrypt.org"'], dnssec: true, ...o });
    const email = (spf: string[], dmarc: string[], o: Partial<Email> = {}): Email => ({ mxPresent: true, spf: parseSpf(spf), dmarc: parseDmarc(dmarc), dkimSelectorsFound: [], ...o });
    const ssl = (o: Partial<Ssl> = {}): Ssl => ({
        ...emptySsl(null),
        host: 'example.com',
        httpsAvailable: true,
        validTo: '2027-01-01T00:00:00.000Z',
        daysUntilExpiry: 90,
        coversHost: true,
        trusted: true,
        protocol: 'TLSv1.3',
        ...o,
    });
    const reg = { ...emptyRegistration('ok'), domainAgeDays: 4000, daysUntilExpiry: 300 };
    const good = email(['v=spf1 mx -all'], ['v=DMARC1; p=reject; rua=mailto:x@example.com']);

    it('scores a clean domain 100 / A with no issues', () => {
        expect(assess(dns(), good, ssl(), reg)).toEqual({ score: 100, grade: 'A', issues: [] });
    });

    it('lists plain-language issues, most severe first', () => {
        const r = assess(dns({ caa: [], dnssec: false }), email(['v=spf1 +all'], []), ssl({ daysUntilExpiry: 9 }), reg);
        const msgs = r.issues.map((i) => i.message);
        expect(msgs).toContain('No DMARC record');
        expect(msgs).toContain('SSL certificate expires in 9 days');
        expect(msgs).toContain('SPF uses +all (anyone may send as this domain)');
        expect(r.issues[0]!.severity).toBe('high');
        expect(r.issues.at(-1)!.severity).toBe('low');
        expect(r.score).toBe(100 - 20 - 15 - 15 - 2 - 3);
        expect(r.grade).toBe('F');
    });

    it('flags missing HTTPS, expired cert, DMARC p=none, and expiring registration', () => {
        expect(assess(dns(), good, { ...emptySsl('ECONNREFUSED'), host: 'example.com' }, reg).issues.map((i) => i.message)).toEqual(['No HTTPS on example.com (ECONNREFUSED)']);
        const expired = assess(dns(), good, ssl({ daysUntilExpiry: -3, trusted: false, trustError: 'CERT_HAS_EXPIRED' }), reg);
        expect(expired.issues.map((i) => i.message)).toEqual(['SSL certificate expired 3 days ago']);
        const none = assess(dns(), email(['v=spf1 -all'], ['v=DMARC1; p=none']), ssl(), { ...reg, daysUntilExpiry: 12 });
        expect(none.issues.map((i) => i.message)).toEqual([
            'Domain registration expires in 12 days',
            'DMARC policy is p=none (monitoring only)',
            'DMARC has no rua= address for aggregate reports',
        ]);
    });

    it('never goes below 0', () => {
        const r = assess(dns({ a: [], ns: ['a'], caa: [], dnssec: false }), email(['v=spf1 +all', 'v=spf1 -all'], []), { ...emptySsl('timeout'), host: 'x' }, { ...reg, daysUntilExpiry: -5, domainAgeDays: 3 });
        expect(r.score).toBe(0);
        expect(r.grade).toBe('F');
    });
});
