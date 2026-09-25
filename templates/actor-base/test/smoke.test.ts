// Live smoke test against a small, stable set of real targets.
// Run with `npm run smoke`. Skipped in the normal unit test run. tools/health runs this on a schedule.
// TODO: replace TARGETS and the assertions with the Actor's real targets and output shape.
import { describe, expect, it } from 'vitest';
import { PoliteClient } from '../src/lib/http.js';

const TARGETS = ['https://httpbin.org/json'];

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({ userAgent: 'Mozilla/5.0 (compatible; __ROBOTS_TOKEN__-smoke/0.1)' });
    for (const url of TARGETS) {
        it(`reads ${url}`, async () => {
            const data = await http.getJson<Record<string, unknown>>(url);
            expect(data).toBeTypeOf('object');
        }, 60_000);
    }
});
