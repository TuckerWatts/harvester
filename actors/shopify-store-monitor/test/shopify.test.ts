import { describe, expect, it } from 'vitest';
import { normalizeStoreUrl, PAGE_SIZE, ShopifyClient, type FetchFn } from '../src/shopify.js';
import { StoreError, type StoreErrorReason } from '../src/types.js';

type Route = (url: URL, n: number) => { status?: number; body?: unknown; headers?: Record<string, string>; finalUrl?: string };

const SHOPIFY = { 'powered-by': 'Shopify' };

/** Fake fetch: routes by pathname, counts calls per path. */
function fakeFetch(routes: Record<string, Route>): { fetchFn: FetchFn; calls: string[] } {
    const calls: string[] = [];
    const counts = new Map<string, number>();
    const fetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        calls.push(url.pathname + url.search);
        const n = (counts.get(url.pathname) ?? 0) + 1;
        counts.set(url.pathname, n);
        const route = routes[url.pathname];
        const r = route ? route(url, n) : { status: 404, body: 'not found' };
        const isJson = typeof r.body === 'object';
        const res = new Response(isJson ? JSON.stringify(r.body) : String(r.body ?? ''), {
            status: r.status ?? 200,
            headers: { 'content-type': isJson ? 'application/json' : 'text/html', ...r.headers },
        });
        Object.defineProperty(res, 'url', { value: r.finalUrl ?? url.toString() });
        return res;
    }) as FetchFn;
    return { fetchFn, calls };
}

const client = (routes: Record<string, Route>) => {
    const f = fakeFetch(routes);
    return { c: new ShopifyClient('https://s.com', { fetchFn: f.fetchFn, delayMs: 0, sleep: async () => {} }), calls: f.calls };
};

const products = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: from + i, title: `P${from + i}`, handle: `p${from + i}`, variants: [], images: [] }));

async function reasonOf(p: Promise<unknown>): Promise<StoreErrorReason> {
    try {
        await p;
    } catch (e) {
        if (e instanceof StoreError) return e.reason;
        throw e;
    }
    throw new Error('expected a StoreError');
}

describe('normalizeStoreUrl', () => {
    it('accepts bare domains and full URLs', () => {
        expect(normalizeStoreUrl('Allbirds.com')).toBe('https://allbirds.com');
        expect(normalizeStoreUrl('http://shop.x.com/collections/sale?x=1')).toBe('https://shop.x.com');
    });
    it('rejects junk', () => {
        expect(() => normalizeStoreUrl('')).toThrow(StoreError);
        expect(() => normalizeStoreUrl('not a url')).toThrow(StoreError);
    });
});

describe('ShopifyClient.probe', () => {
    it('returns store info for a working store', async () => {
        const { c } = client({
            '/products.json': () => ({ body: { products: products(1, 1) }, headers: SHOPIFY }),
            '/meta.json': () => ({ body: { name: 'S Shop', currency: 'EUR' } }),
        });
        expect(await c.probe()).toEqual({ origin: 'https://s.com', domain: 's.com', name: 'S Shop', currency: 'EUR' });
    });

    it('classifies each failure', async () => {
        const cases: [StoreErrorReason, Record<string, Route>][] = [
            ['not_shopify', {}],
            ['json_disabled', { '/products.json': () => ({ status: 404, headers: SHOPIFY }) }],
            ['json_disabled', { '/meta.json': () => ({ body: { currency: 'USD' } }) }],
            ['password_protected', { '/products.json': () => ({ status: 200, body: '<html>', finalUrl: 'https://s.com/password' }) }],
            ['password_protected', { '/products.json': () => ({ status: 401 }) }],
            ['blocked', { '/products.json': () => ({ status: 430 }) }],
            ['blocked', { '/products.json': () => ({ status: 403 }) }],
            ['rate_limited', { '/products.json': () => ({ status: 429 }) }],
            ['robots_disallowed', { '/robots.txt': () => ({ body: 'User-agent: *\nDisallow: /products.json' }) }],
        ];
        for (const [reason, routes] of cases) expect(await reasonOf(client(routes).c.probe()), reason).toBe(reason);
    });

    it('reports a missing collection', async () => {
        const { c } = client({ '/collections/nope/products.json': () => ({ status: 404, headers: SHOPIFY }) });
        expect(await reasonOf(c.probe('nope'))).toBe('collection_not_found');
    });

    it('retries after a 429 and then succeeds', async () => {
        const { c, calls } = client({
            '/products.json': (_u, n) => (n === 1 ? { status: 429, headers: { 'retry-after': '2' } } : { body: { products: products(1, 1) } }),
        });
        await c.probe();
        expect(calls.filter((p) => p.startsWith('/products.json'))).toHaveLength(2);
    });

    it('follows a domain redirect for later requests', async () => {
        const { c } = client({ '/products.json': () => ({ body: { products: [] }, finalUrl: 'https://www.real.com/products.json?limit=1&page=1' }) });
        const info = await c.probe();
        expect(info.origin).toBe('https://www.real.com');
        expect(info.domain).toBe('real.com');
    });
});

describe('ShopifyClient.products', () => {
    const collect = async (c: ShopifyClient) => {
        const out: number[] = [];
        for await (const page of c.products()) out.push(page.length);
        return out;
    };

    it('pages until a short page', async () => {
        const { c } = client({
            '/products.json': (u) => {
                const page = Number(u.searchParams.get('page'));
                return { body: { products: page < 3 ? products(page * 1000, PAGE_SIZE) : products(9000, 7) } };
            },
        });
        expect(await collect(c)).toEqual([PAGE_SIZE, PAGE_SIZE, 7]);
    });

    it('stops on an empty page', async () => {
        const { c } = client({
            '/products.json': (u) => ({ body: { products: u.searchParams.get('page') === '1' ? products(1, PAGE_SIZE) : [] } }),
        });
        expect(await collect(c)).toEqual([PAGE_SIZE]);
    });

    it('stops when a store ignores the page parameter', async () => {
        const { c, calls } = client({ '/products.json': () => ({ body: { products: products(1, PAGE_SIZE) } }) });
        expect(await collect(c)).toEqual([PAGE_SIZE]);
        expect(calls.filter((p) => p.startsWith('/products.json'))).toHaveLength(2);
    });
});
