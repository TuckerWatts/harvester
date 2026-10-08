// Live smoke test against the CPSC Recalls API and openFDA. Run with `npm run smoke`. Skipped in the normal unit test run.
// Makes 4 requests (one per source) with a 30-day window.
import { describe, expect, it } from 'vitest';
import { PoliteClient } from '../src/lib/http.js';
import { fromCpsc, fromFda, RecallsClient, windowFor } from '../src/recalls.js';

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({ userAgent: 'Mozilla/5.0 (compatible; ProductRecallsMonitor-smoke/0.1; +https://apify.com/harvestworks/product-recalls-monitor)', timeoutMs: 60_000 });
    const client = new RecallsClient(http, http, { hasApiKey: false });
    const win = windowFor(30);

    it('reads recent CPSC recalls', async () => {
        const raws = await client.cpsc(win);
        expect(raws.length).toBeGreaterThan(0);
        const r = fromCpsc(raws[0]!);
        expect(r.recallId).toMatch(/^\d+$/);
        expect(r.date >= win.start.toISOString().slice(0, 10)).toBe(true);
        expect(r.url).toMatch(/^https:\/\/www\.cpsc\.gov\//);
    }, 60_000);

    for (const source of ['fda-food', 'fda-drug', 'fda-device'] as const) {
        it(`reads recent ${source} enforcement reports`, async () => {
            const { records } = await client.fda(source, win);
            expect(records.length).toBeGreaterThan(0);
            const r = fromFda(source, records[0]!);
            expect(r.recallId).toMatch(/^[A-Z]-\d+-\d{4}$/);
            expect(r.classification).toMatch(/^Class I{1,3}$/);
            expect(r.date >= win.start.toISOString().slice(0, 10)).toBe(true);
        }, 60_000);
    }
});
