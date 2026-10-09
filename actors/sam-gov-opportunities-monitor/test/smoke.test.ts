// Live smoke test against the SAM.gov Get Opportunities API. Needs SAM_API_KEY; skipped without it.
// Run with `SAM_API_KEY=... npm run smoke`. Uses one API request of the key's daily quota.
import { describe, expect, it } from 'vitest';
import { PoliteClient } from '../src/lib/http.js';
import { planQueries, searchAll, toOpportunity } from '../src/sam.js';

const apiKey = process.env.SAM_API_KEY;

describe.skipIf(!process.env.SMOKE || !apiKey)('live smoke', () => {
    it('finds recent IT services opportunities', async () => {
        const http = new PoliteClient({ userAgent: 'Mozilla/5.0 (compatible; SamGovOpportunitiesMonitor-smoke/0.1)', delayMs: 1000 });
        const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
        const { queries } = planQueries({ keywords: [], naicsCodes: ['541512'], setAsides: [], states: [], noticeTypes: [], postedFrom: day(14), postedTo: day(0) });
        const r = await searchAll(http, queries[0]!, apiKey!, { maxPages: 1 });
        expect(r.totalRecords).toBeGreaterThan(0);
        const o = toOpportunity(r.items[0]!);
        expect(o.noticeId).toBeTruthy();
        expect(o.naicsCode).toBe('541512');
        expect(o.samUrl).toMatch(/^https:\/\/sam\.gov\/opp\//);
        expect(JSON.stringify(o)).not.toContain(apiKey!);
    }, 60_000);
});
