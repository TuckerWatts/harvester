// Live smoke test against the Federal Register API v1. Run with `npm run smoke`. Skipped in the normal unit test run.
// tools/health runs this on a schedule. EPA publishes documents nearly every business day, so a 14-day window is never empty.
import { describe, expect, it } from 'vitest';
import { PoliteClient } from '../src/lib/http.js';
import { FederalRegister, resolveAgencies, sinceDate, toDocument } from '../src/fr.js';

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({
        userAgent: 'Mozilla/5.0 (compatible; FederalRegisterMonitor-smoke/0.1; +https://apify.com/harvestworks/federal-register-monitor)',
        delayMs: 1_000,
    });
    const fr = new FederalRegister(http, 100);

    it('finds recent EPA documents and normalizes them', async () => {
        const { docs } = await fr.search({ term: null, agencies: ['environmental-protection-agency'], types: [], since: sinceDate(14), significantOnly: false });
        expect(docs.length).toBeGreaterThan(0);
        const d = toDocument(docs[0]!);
        expect(d.documentNumber).toMatch(/^\d{4}-\d+$/);
        expect(d.title).toBeTruthy();
        expect(['Rule', 'Proposed Rule', 'Notice', 'Presidential Document']).toContain(d.documentType);
        expect(d.agencies.map((a) => a.slug)).toContain('environmental-protection-agency');
        expect(d.htmlUrl).toMatch(/^https:\/\/www\.federalregister\.gov\/documents\//);
    }, 60_000);

    it('runs a keyword search and resolves agencies from the live list', async () => {
        const { docs } = await fr.search({ term: 'safety', agencies: [], types: ['NOTICE'], since: sinceDate(14), significantOnly: false });
        expect(docs.length).toBeGreaterThan(0);
        expect(docs.every((d) => d.type === 'Notice')).toBe(true);
        const { resolved } = resolveAgencies(['EPA', 'securities-and-exchange-commission'], await fr.agencies());
        expect([...resolved.values()]).toEqual(['environmental-protection-agency', 'securities-and-exchange-commission']);
    }, 60_000);
});
