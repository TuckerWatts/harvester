import { describe, expect, it } from 'vitest';
import { TargetError } from '../src/lib/errors.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import { challengeAwareFetch, challengeVendorFromHtml, fetchHomepage, toTarget } from '../src/page.js';

type Reply = { status?: number; body?: string; headers?: Record<string, string> | [string, string][]; url?: string };

function fake(routes: Record<string, () => Reply>) {
    const calls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
        const u = new URL(String(input));
        calls.push(u.origin + u.pathname);
        const r = routes[u.origin + u.pathname]?.() ?? { status: 404, body: '' };
        const res = new Response(r.body ?? '', { status: r.status ?? 200, headers: r.headers ?? { 'content-type': 'text/html' } });
        Object.defineProperty(res, 'url', { value: r.url ?? u.href });
        return res;
    }) as FetchFn;
    const http = new PoliteClient({ userAgent: 'test', robotsToken: 'TechStackDetector', delayMs: 0, maxAttempts: 2, fetchFn: challengeAwareFetch(fetchFn), sleep: async () => {} });
    return { http, calls };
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

describe('toTarget', () => {
    it('normalizes domains and URLs to the homepage', () => {
        expect(toTarget('Example.COM')).toEqual({ input: 'Example.COM', url: 'https://example.com/', schemeGuessed: true });
        expect(toTarget('http://www.example.co.uk/shop?x=1').url).toBe('http://www.example.co.uk/');
        expect(toTarget(' example.com/about ').url).toBe('https://example.com/');
        expect(toTarget('https://example.com:8443/').url).toBe('https://example.com:8443/');
    });
    it('rejects non-web input', () => {
        for (const bad of ['not a url', 'ftp://example.com', 'localhost', 'http://192.168.0.1/', 'https://user:pw@example.com', 'printer.local'])
            expect(() => toTarget(bad), bad).toThrow(TargetError);
    });
});

describe('fetchHomepage', () => {
    it('returns headers, cookie names (no values) and HTML', async () => {
        const { http } = fake({
            'https://a.example/': () => ({ body: '<title>A</title>', headers: [['content-type', 'text/html; charset=utf-8'], ['set-cookie', 'PHPSESSID=secretvalue; Path=/'], ['set-cookie', '_shopify_y=abc; Path=/'], ['server', 'nginx']] }),
        });
        const p = await fetchHomepage(http, 'https://a.example/');
        expect(p.statusCode).toBe(200);
        expect(p.cookieNames).toEqual(['PHPSESSID', '_shopify_y']);
        expect(JSON.stringify(p)).not.toContain('secretvalue');
        expect(p.headers.server).toBe('nginx');
        expect(p.headers['set-cookie']).toBeUndefined();
        expect(p.html).toBe('<title>A</title>');
    });

    it('skips a site whose robots.txt disallows "/" without fetching the homepage', async () => {
        const { http, calls } = fake({ 'https://a.example/robots.txt': () => ({ body: 'User-agent: *\nDisallow: /', headers: { 'content-type': 'text/plain' } }) });
        expect(await reasonOf(fetchHomepage(http, 'https://a.example/'))).toBe('robots_disallowed');
        expect(calls).toEqual(['https://a.example/robots.txt']);
    });

    it('checks robots.txt of the origin it was redirected to', async () => {
        const { http } = fake({
            'https://a.example/': () => ({ body: '<p>hi</p>', url: 'https://www.a.example/' }),
            'https://www.a.example/robots.txt': () => ({ body: 'User-agent: TechStackDetector\nDisallow: /', headers: { 'content-type': 'text/plain' } }),
        });
        expect(await reasonOf(fetchHomepage(http, 'https://a.example/'))).toBe('robots_disallowed');
    });

    it('reports 403, Cloudflare challenges and challenge pages as blocked, without retrying', async () => {
        const f403 = fake({ 'https://a.example/': () => ({ status: 403, body: 'nope' }) });
        expect(await reasonOf(fetchHomepage(f403.http, 'https://a.example/'))).toBe('blocked');

        const cf = fake({ 'https://a.example/': () => ({ status: 503, body: 'x', headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' } }) });
        expect(await reasonOf(fetchHomepage(cf.http, 'https://a.example/'))).toBe('blocked');
        expect(cf.calls.filter((c) => c === 'https://a.example/')).toHaveLength(1);

        const page = '<html><head><title>Just a moment...</title><script>window._cf_chl_opt={}</script></head></html>';
        const cf200 = fake({ 'https://a.example/': () => ({ body: page }) });
        expect(await reasonOf(fetchHomepage(cf200.http, 'https://a.example/'))).toBe('blocked');
    });

    it('maps 404 and other HTTP errors', async () => {
        expect(await reasonOf(fetchHomepage(fake({}).http, 'https://a.example/'))).toBe('not_found');
        const f = fake({ 'https://a.example/': () => ({ status: 418, body: '' }) });
        expect(await reasonOf(fetchHomepage(f.http, 'https://a.example/'))).toBe('http_error');
    });

    it('reads at most maxBytes of HTML', async () => {
        const { http } = fake({ 'https://a.example/': () => ({ body: 'x'.repeat(5000) }) });
        const p = await fetchHomepage(http, 'https://a.example/', 1000);
        expect(p.html.length).toBe(1000);
        expect(p.truncated).toBe(true);
    });

    it('does not read non-HTML bodies but keeps headers', async () => {
        const { http } = fake({ 'https://a.example/': () => ({ body: '{"a":1}', headers: { 'content-type': 'application/json', server: 'cloudflare' } }) });
        const p = await fetchHomepage(http, 'https://a.example/');
        expect(p.html).toBe('');
        expect(p.headers.server).toBe('cloudflare');
    });
});

describe('challengeVendorFromHtml', () => {
    it('does not flag normal pages that load Cloudflare scripts', () => {
        expect(challengeVendorFromHtml('<title>Shop</title><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>')).toBeNull();
    });
});
