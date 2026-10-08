// Live smoke test against a small, stable set of real domains: DoH, RDAP, TLS handshake and scoring end to end.
// Run with `npm run smoke`. Skipped in the normal unit test run. tools/health runs this on a schedule.
import { describe, expect, it } from 'vitest';
import { assess } from '../src/checks.js';
import { PoliteClient } from '../src/lib/http.js';
import { checkDns, checkEmail, checkSsl, Doh, Rdap } from '../src/lookup.js';

const UA = 'Mozilla/5.0 (compatible; DomainHealthCheck-smoke/0.1)';
const TARGETS = ['example.com', 'apify.com'];

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const doh = new Doh(new PoliteClient({ userAgent: UA, delayMs: 20 }));
    const rdap = new Rdap(new PoliteClient({ userAgent: UA, delayMs: 1000 }));
    for (const domain of TARGETS) {
        it(`checks ${domain}`, async () => {
            const { dns, exists } = await checkDns(doh, domain);
            expect(exists).toBe(true);
            expect(dns.ns.length).toBeGreaterThan(0);
            const [email, ssl, reg] = await Promise.all([checkEmail(doh, domain, dns), checkSsl(domain, dns), rdap.lookup(domain)]);
            expect(email.spf.record).toMatch(/^v=spf1/);
            expect(email.dmarc.policy).not.toBeNull();
            expect(ssl.httpsAvailable).toBe(true);
            expect(ssl.coversHost).toBe(true);
            expect(ssl.daysUntilExpiry).toBeGreaterThan(0);
            expect(reg.lookup).toBe('ok');
            expect(reg.createdAt).toMatch(/^\d{4}-/);
            expect(reg.registrar).toBeTruthy();
            const { score } = assess(dns, email, ssl, reg);
            expect(score).toBeGreaterThanOrEqual(0);
            expect(score).toBeLessThanOrEqual(100);
        }, 60_000);
    }

    it('reports a ccTLD without RDAP as unsupported, not an error', async () => {
        expect((await rdap.lookup('denic.de')).lookup).toBe('unsupported_tld');
    }, 30_000);
});
