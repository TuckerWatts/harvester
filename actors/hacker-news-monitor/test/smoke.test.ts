// Live smoke test against the HN Search API. Run with `npm run smoke`. Skipped in the normal unit test run.
import { describe, expect, it } from 'vitest';
import { search } from '../src/hn.js';
import { PoliteClient } from '../src/lib/http.js';

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({ userAgent: 'Mozilla/5.0 (compatible; HackerNewsMonitor-smoke/0.1)', delayMs: 500 });
    const weekAgo = Math.floor(Date.now() / 1000) - 7 * 86400;

    for (const kind of ['story', 'comment'] as const) {
        it(`finds recent ${kind} mentions of a common word`, async () => {
            const r = await search(http, { keyword: 'google', kind, sinceEpoch: weekAgo });
            expect(r.mentions.length).toBeGreaterThan(0);
            const m = r.mentions[0]!;
            expect(m.hnUrl).toMatch(/^https:\/\/news\.ycombinator\.com\/item\?id=\d+$/);
            expect(Date.parse(m.createdAt) / 1000).toBeGreaterThan(weekAgo);
        }, 60_000);
    }
});
