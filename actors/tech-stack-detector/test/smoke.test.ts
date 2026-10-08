// Live smoke test against a small, stable set of real sites whose robots.txt allows "/".
// Run with `npm run smoke`. Skipped in the normal unit test run. tools/health runs this on a schedule.
import { describe, expect, it } from 'vitest';
import { detect } from '../src/detect.js';
import { PoliteClient } from '../src/lib/http.js';
import { challengeAwareFetch, fetchHomepage } from '../src/page.js';

const TARGETS: Array<[string, string]> = [
    ['https://wordpress.org/', 'WordPress'],
    ['https://webflow.com/', 'Webflow'],
    ['https://react.dev/', 'Next.js'],
];

describe.skipIf(!process.env.SMOKE)('live smoke', () => {
    const http = new PoliteClient({
        userAgent: 'Mozilla/5.0 (compatible; TechStackDetector-smoke/0.1; +https://apify.com/harvestworks/tech-stack-detector)',
        robotsToken: 'TechStackDetector',
        maxAttempts: 2,
        fetchFn: challengeAwareFetch(),
    });
    for (const [url, expected] of TARGETS) {
        it(`detects ${expected} on ${url}`, async () => {
            const page = await fetchHomepage(http, url);
            expect(page.statusCode).toBe(200);
            const { technologies } = detect({ headers: page.headers, cookieNames: page.cookieNames, html: page.html, url: page.finalUrl });
            expect(technologies.map((t) => t.name)).toContain(expected);
        }, 60_000);
    }
});
