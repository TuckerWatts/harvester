// Website Tech Stack Detector: fetches each site's homepage once (robots.txt respected, plain HTTP, no browser)
// and reports the technologies it can see in headers, cookie names, meta tags, script/link URLs and HTML markers.
import { Actor, log } from 'apify';
import { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';
import { detect, primaryPlatform, summarize } from './detect.js';
import { challengeAwareFetch, fetchHomepage, toTarget, type Reason, type Target } from './page.js';

export interface Input {
    urls: string[];
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'site';
const MAX_TARGETS = 1000;
const CONCURRENCY = 16;

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ urls: [] } as Input);
const raw = [...new Set((input.urls ?? []).map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean))];
if (raw.length === 0) await Actor.fail('Input "urls" is empty. Add at least one website, e.g. "shopify.com" or "https://www.example.com".');
if (raw.length > MAX_TARGETS) await Actor.fail(`Too many websites (${raw.length}). The limit is ${MAX_TARGETS} per run; split them across runs.`);

// Normalize to homepages and drop duplicates (example.com and https://example.com/about are the same site).
const targets = new Map<string, Target | TargetError<Reason>>();
for (const r of raw) {
    try {
        const t = toTarget(r);
        if (![...targets.values()].some((x) => !(x instanceof TargetError) && x.url === t.url)) targets.set(r, t);
    } catch (err) {
        if (!(err instanceof TargetError)) throw err;
        targets.set(r, err as TargetError<Reason>);
    }
}

const http = new PoliteClient({
    userAgent: 'Mozilla/5.0 (compatible; TechStackDetector/0.1; +https://apify.com/harvestworks/tech-stack-detector)',
    robotsToken: 'TechStackDetector',
    delayMs: 1000,
    timeoutMs: 20_000,
    maxAttempts: 2,
    fetchFn: challengeAwareFetch(),
    log: (m) => log.info(m),
});
const charger = new Charger(RESULT_EVENT);

const summaries = await runTargets([...targets.keys()], {
    charger,
    concurrency: CONCURRENCY,
    handle: async (key) => {
        const t = targets.get(key)!;
        if (t instanceof TargetError) throw t;
        let url = t.url;
        let page;
        try {
            page = await fetchHomepage(http, url);
        } catch (err) {
            // A bare domain that can't be reached over HTTPS gets one plain-HTTP try.
            if (!(err instanceof TargetError) || err.reason !== 'network_error' || !t.schemeGuessed) throw err;
            url = url.replace(/^https:/, 'http:');
            page = await fetchHomepage(http, url);
        }
        const { technologies, title } = detect({ headers: page.headers, cookieNames: page.cookieNames, html: page.html, url: page.finalUrl });
        const row = {
            type: 'site',
            input: t.input,
            url,
            finalUrl: page.finalUrl,
            statusCode: page.statusCode,
            title,
            platform: primaryPlatform(technologies),
            technologyCount: technologies.length,
            technologies,
            categories: summarize(technologies),
            htmlTruncated: page.truncated,
            scrapedAt: new Date().toISOString(),
        };
        const pushed = await charger.push([row]);
        return { target: t.input, status: 'ok', results: pushed, message: `${technologies.length} technologies` };
    },
});

await finish(summaries, charger, 'sites analyzed');
