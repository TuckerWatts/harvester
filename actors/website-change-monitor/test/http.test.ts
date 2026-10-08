import { describe, expect, it } from 'vitest';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import { TargetError } from '../src/lib/errors.js';

type Route = (n: number) => { status?: number; body?: unknown; headers?: Record<string, string> };

/** Fake fetch: routes by pathname, counts calls per path. */
function fakeFetch(routes: Record<string, Route>) {
    const calls: string[] = [];
    const counts = new Map<string, number>();
    const fetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        calls.push(url.pathname + url.search);
        const n = (counts.get(url.pathname) ?? 0) + 1;
        counts.set(url.pathname, n);
        const r = routes[url.pathname]?.(n) ?? { status: 404, body: 'not found' };
        const isJson = typeof r.body === 'object';
        return new Response(isJson ? JSON.stringify(r.body) : String(r.body ?? ''), {
            status: r.status ?? 200,
            headers: { 'content-type': isJson ? 'application/json' : 'text/plain', ...r.headers },
        });
    }) as FetchFn;
    return { fetchFn, calls };
}

function client(routes: Record<string, Route>, robotsToken?: string) {
    const f = fakeFetch(routes);
    const sleeps: number[] = [];
    const c = new PoliteClient({ userAgent: 'test', robotsToken, delayMs: 0, fetchFn: f.fetchFn, sleep: async (ms) => void sleeps.push(ms) });
    return { c, calls: f.calls, sleeps };
}

async function reasonOf(p: Promise<unknown>): Promise<string> {
    try {
        await p;
    } catch (err) {
        if (err instanceof TargetError) return err.reason;
        throw err;
    }
    throw new Error('expected a TargetError');
}

describe('PoliteClient', () => {
    it('waits the robots.txt Crawl-delay between requests to that origin (capped at 30s)', async () => {
        const { c, sleeps } = client(
            { '/robots.txt': () => ({ body: 'User-agent: *\nCrawl-delay: 4' }), '/a': () => ({ body: {} }) },
            'TestBot',
        );
        await c.getJson('https://x.com/a');
        await c.getJson('https://x.com/a');
        expect(sleeps.some((ms) => ms > 3000 && ms <= 4000)).toBe(true);
        const slow = client({ '/robots.txt': () => ({ body: 'User-agent: testbot\nCrawl-delay: 600' }), '/a': () => ({ body: {} }) }, 'TestBot');
        await slow.c.getJson('https://y.com/a');
        await slow.c.getJson('https://y.com/a');
        // The fake sleep doesn't advance the clock, so slots stack: 30s gaps show as 30s, then 60s from "now".
        expect(slow.sleeps.filter((ms) => ms > 1000).map((ms) => Math.round(ms / 1000))).toEqual([30, 60]);
    });

    it('returns parsed JSON', async () => {
        const { c } = client({ '/a': () => ({ body: { ok: 1 } }) });
        expect(await c.getJson('https://x.com/a')).toEqual({ ok: 1 });
    });

    it('retries 429 honoring Retry-After, then succeeds', async () => {
        const { c, sleeps } = client({ '/a': (n) => (n === 1 ? { status: 429, headers: { 'retry-after': '3' } } : { body: { ok: 1 } }) });
        expect(await c.getJson('https://x.com/a')).toEqual({ ok: 1 });
        expect(sleeps).toContain(3000);
    });

    it('gives up on persistent 429 with rate_limited', async () => {
        const { c, calls } = client({ '/a': () => ({ status: 429 }) });
        expect(await reasonOf(c.getJson('https://x.com/a'))).toBe('rate_limited');
        expect(calls).toHaveLength(4);
    });

    it('maps 403 to blocked without retrying', async () => {
        const { c, calls } = client({ '/a': () => ({ status: 403 }) });
        expect(await reasonOf(c.getJson('https://x.com/a'))).toBe('blocked');
        expect(calls).toHaveLength(1);
    });

    it('maps 404 to not_found and bad JSON to network_error', async () => {
        const { c } = client({ '/bad': () => ({ body: '<html>' , headers: { 'content-type': 'application/json' } }) });
        expect(await reasonOf(c.getJson('https://x.com/missing'))).toBe('not_found');
        expect(await reasonOf(c.getJson('https://x.com/bad'))).toBe('network_error');
    });

    it('honors robots.txt when a token is set, fetching it once per origin', async () => {
        const { c, calls } = client(
            { '/robots.txt': () => ({ body: 'User-agent: *\nDisallow: /private' }), '/public': () => ({ body: {} }) },
            'TestBot',
        );
        expect(await reasonOf(c.getJson('https://x.com/private/1'))).toBe('robots_disallowed');
        expect(await c.getJson('https://x.com/public')).toEqual({});
        expect(calls.filter((p) => p === '/robots.txt')).toHaveLength(1);
    });

    it('spaces concurrent requests to one origin instead of firing them together', async () => {
        const f = fakeFetch({ '/a': () => ({ body: {} }) });
        const sleeps: number[] = [];
        const c = new PoliteClient({ userAgent: 'test', delayMs: 1000, fetchFn: f.fetchFn, sleep: async (ms) => void sleeps.push(ms) });
        await Promise.all([c.getJson('https://x.com/a'), c.getJson('https://x.com/a'), c.getJson('https://x.com/a')]);
        expect(sleeps).toHaveLength(2);
        expect(Math.min(...sleeps)).toBeGreaterThan(900);
        expect(Math.max(...sleeps)).toBeGreaterThan(1900);
    });

    it('maps a malformed URL to invalid_input', async () => {
        const { c } = client({});
        expect(await reasonOf(c.getJson('http://'))).toBe('invalid_input');
    });

    it('skips robots.txt when no token is set', async () => {
        const { c, calls } = client({ '/a': () => ({ body: {} }) });
        await c.getJson('https://x.com/a');
        expect(calls).toEqual(['/a']);
    });
});
