import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TargetError } from '../src/lib/errors.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import { fetchPage, looksLikeChallenge } from '../src/fetch.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

type Route = { status?: number; body?: string; type?: string };
function client(routes: Record<string, Route>) {
    const fetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const r = routes[url.pathname] ?? { status: 404, body: 'nope' };
        return new Response(r.body ?? '', { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/html; charset=utf-8' } });
    }) as FetchFn;
    return new PoliteClient({ userAgent: 'test', robotsToken: 'WebsiteChangeMonitor', delayMs: 0, maxAttempts: 1, fetchFn, sleep: async () => {} });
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

const robots = { status: 200, type: 'text/plain', body: 'User-agent: *\nDisallow: /private\n' };

describe('fetchPage', () => {
    it('returns an HTML page', async () => {
        const page = await fetchPage(client({ '/robots.txt': robots, '/pricing': { body: fixture('pricing-v1.html') } }), 'https://a.test/pricing');
        expect(page.contentType).toBe('text/html');
        expect(page.body).toContain('Simple pricing');
    });

    it('maps failures to reason codes', async () => {
        const c = client({
            '/robots.txt': robots,
            '/private': { body: 'x' },
            '/login-wall': { status: 403 },
            '/gone': { status: 410 },
            '/challenge': { status: 200, body: fixture('challenge.html') },
            '/report.pdf': { type: 'application/pdf', body: '%PDF' },
            '/teapot': { status: 418 },
        });
        expect(await reasonOf(fetchPage(c, 'https://a.test/private'))).toBe('robots_disallowed');
        expect(await reasonOf(fetchPage(c, 'https://a.test/login-wall'))).toBe('blocked');
        expect(await reasonOf(fetchPage(c, 'https://a.test/gone'))).toBe('not_found');
        expect(await reasonOf(fetchPage(c, 'https://a.test/missing'))).toBe('not_found');
        expect(await reasonOf(fetchPage(c, 'https://a.test/challenge'))).toBe('blocked');
        expect(await reasonOf(fetchPage(c, 'https://a.test/report.pdf'))).toBe('unsupported_content');
        expect(await reasonOf(fetchPage(c, 'https://a.test/teapot'))).toBe('http_error');
        expect(await reasonOf(fetchPage(c, 'ftp://a.test/x'))).toBe('invalid_input');
        expect(await reasonOf(fetchPage(c, 'not a url'))).toBe('invalid_input');
    });

    it('does not mistake a normal page for a challenge', () => {
        expect(looksLikeChallenge(fixture('pricing-v1.html'))).toBe(false);
        expect(looksLikeChallenge(fixture('challenge.html'))).toBe(true);
    });
});
