// Live smoke test against EDGAR. Run with `npm run smoke`. Skipped in the normal unit test run.
import { describe, expect, it } from 'vitest';
import { Edgar, looksLikeIndividual, toFilings } from '../src/edgar.js';
import { PoliteClient } from '../src/lib/http.js';

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const edgar = new Edgar(new PoliteClient({ userAgent: 'HarvestWorks SecFilingsMonitor-smoke/0.1 (+https://apify.com/harvestworks/sec-filings-monitor)', delayMs: 200 }));

    for (const ticker of ['AAPL', 'MSFT', 'BRK.B']) {
        it(`reads ${ticker}`, async () => {
            const { cik } = await edgar.resolve(ticker);
            const sub = await edgar.submissions(cik);
            expect(looksLikeIndividual(sub)).toBe(false);
            const rows = toFilings(sub, { formTypes: [], includeAmendments: true, since: '2025-01-01' });
            expect(rows.length).toBeGreaterThan(0);
            expect(rows[0]!.documentUrl).toMatch(/^https:\/\/www\.sec\.gov\/Archives\//);
        }, 60_000);
    }

    it('refuses an individual filer', async () => {
        expect(looksLikeIndividual(await edgar.submissions('0001214156'))).toBe(true);
    }, 60_000);
});
