import { beforeEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../src/shopify/diff.js';
import type { FetchFn } from '../src/shopify/shopify.js';
import { checkStore, runDigest, storeKey, validateSubscribers, type RunOptions, type StateStore } from '../src/run.js';

class MemoryState implements StateStore {
    snaps = new Map<string, Snapshot>();
    shrink = new Set<string>();
    async getSnapshot(k: string) { return structuredClone(this.snaps.get(k) ?? null); }
    async putSnapshot(k: string, s: Snapshot) { this.snaps.set(k, structuredClone(s)); }
    async getShrink(k: string) { return this.shrink.has(k); }
    async setShrink(k: string, on: boolean) { if (on) this.shrink.add(k); else this.shrink.delete(k); }
}

const T1 = 'a'.repeat(32);
const T2 = 'b'.repeat(32);

interface FakeProduct { id: number; price: number; available?: boolean }

/** One fake Shopify store per hostname. `catalog` can be replaced between runs. */
class FakeWeb {
    catalogs = new Map<string, FakeProduct[]>();
    status = new Map<string, number>();
    fetches: string[] = [];

    fetchFn: FetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        this.fetches.push(`${url.hostname}${url.pathname}`);
        const json = (body: unknown, status = 200) => {
            const res = new Response(JSON.stringify(body), {
                status, headers: { 'content-type': 'application/json', 'powered-by': 'Shopify' },
            });
            Object.defineProperty(res, 'url', { value: url.toString() });
            return res;
        };
        const catalog = this.catalogs.get(url.hostname);
        if (!catalog) return new Response('<html>', { status: 404, headers: { 'content-type': 'text/html' } });
        const status = this.status.get(url.hostname);
        if (status) return json({}, status);
        if (url.pathname === '/robots.txt') return new Response('', { status: 404 });
        if (url.pathname === '/meta.json') return json({ name: url.hostname.toUpperCase(), currency: 'USD' });
        if (url.pathname === '/products.json') {
            const page = Number(url.searchParams.get('page'));
            const limit = Number(url.searchParams.get('limit'));
            const slice = catalog.slice((page - 1) * limit, page * limit);
            return json({ products: slice.map(raw) });
        }
        return json({}, 404);
    }) as FetchFn;
}

const raw = (p: FakeProduct) => ({
    id: p.id, title: `Product ${p.id}`, handle: `p${p.id}`, body_html: null, published_at: null,
    created_at: '', updated_at: '', vendor: 'V', product_type: '', tags: [], images: [],
    variants: [{
        id: p.id * 10, title: 'Default Title', option1: null, option2: null, option3: null, sku: null,
        available: p.available ?? true, price: p.price.toFixed(2), compare_at_price: null, grams: 0, created_at: '', updated_at: '',
    }],
});

const catalog = (n: number, price = 10): FakeProduct[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, price }));

let state: MemoryState;
let web: FakeWeb;
const opts = (now = '2026-10-06T07:00:00Z'): RunOptions => ({ state, now, fetchFn: web.fetchFn, delayMs: 0, sleep: async () => {} });

beforeEach(() => {
    state = new MemoryState();
    web = new FakeWeb();
});

describe('storeKey', () => {
    it('treats scheme, case, www and paths as the same store', () => {
        expect(storeKey('https://WWW.Rival.com/collections/sale')).toBe('rival.com');
        expect(storeKey('rival.com')).toBe('rival.com');
    });
});

describe('checkStore', () => {
    it('records a baseline first, then reports changes', async () => {
        web.catalogs.set('rival.com', catalog(3));
        const first = await checkStore('rival.com', opts());
        expect(first).toMatchObject({ baseline: true, productCount: 3, error: null, changes: [] });

        web.catalogs.set('rival.com', [{ id: 1, price: 7 }, { id: 2, price: 10, available: false }, { id: 3, price: 10 }, { id: 4, price: 25 }]);
        const second = await checkStore('rival.com', opts('2026-10-07T07:00:00Z'));
        expect(second.baseline).toBe(false);
        expect(second.changes.map((c) => c.changeType).sort()).toEqual(['new_product', 'price_drop', 'sold_out']);
    });

    it('treats a sudden catalog collapse as a glitch once, then accepts it', async () => {
        web.catalogs.set('rival.com', catalog(100));
        await checkStore('rival.com', opts());

        web.catalogs.set('rival.com', []);
        const glitch = await checkStore('rival.com', opts());
        expect(glitch.error).toMatch(/dropped from 100 to 0/);
        expect(glitch.changes).toEqual([]);

        // The store recovers: nothing was lost, so no false "removed"/"new" storm.
        web.catalogs.set('rival.com', catalog(100));
        expect((await checkStore('rival.com', opts())).changes).toEqual([]);

        // A real, persistent shrink is accepted on the second run in a row.
        web.catalogs.set('rival.com', catalog(10));
        expect((await checkStore('rival.com', opts())).error).toMatch(/dropped/);
        const accepted = await checkStore('rival.com', opts());
        expect(accepted.error).toBeNull();
        expect(accepted.changes.filter((c) => c.changeType === 'removed_product')).toHaveLength(90);
    });

    it('keeps the snapshot when a store errors, so changes show up once it recovers', async () => {
        web.catalogs.set('rival.com', catalog(2));
        await checkStore('rival.com', opts());

        web.status.set('rival.com', 403);
        expect((await checkStore('rival.com', opts())).error).toMatch(/refused access/);

        web.status.delete('rival.com');
        web.catalogs.set('rival.com', [{ id: 1, price: 5 }, { id: 2, price: 10 }]);
        expect((await checkStore('rival.com', opts())).changes.map((c) => c.changeType)).toEqual(['price_drop']);
    });

    it('explains non-Shopify sites', async () => {
        expect((await checkStore('example.com', opts())).error).toMatch(/does not look like a Shopify store/);
    });
});

describe('runDigest', () => {
    it('checks a store once even when subscribers spell it differently, and both see the changes', async () => {
        web.catalogs.set('rival.com', catalog(2));
        const subs = [
            { token: T1, competitors: ['rival.com'] },
            { token: T2, competitors: ['https://WWW.rival.com/'] },
        ];
        await runDigest(subs, opts('2026-10-06T07:00:00Z'));

        web.catalogs.set('rival.com', [{ id: 1, price: 5 }, { id: 2, price: 10 }]);
        web.fetches = [];
        const digests = await runDigest(subs, opts('2026-10-07T07:00:00Z'));
        expect(digests.map((d) => [d.token, d.date, d.changes])).toEqual([[T1, '2026-10-07', 1], [T2, '2026-10-07', 1]]);
        expect(digests[0]!.html).toContain('Price drops (1)');
        expect(web.fetches.filter((f) => f === 'rival.com/meta.json')).toHaveLength(1);
    });

    it('reports an invalid store URL in the digest without failing the run', async () => {
        web.catalogs.set('rival.com', catalog(1));
        const [d] = await runDigest([{ token: T1, competitors: ['not a url', 'rival.com'] }], opts());
        expect(d!.html).toContain("Couldn't check this store");
        expect(d!.html).toContain('Now watching 1 products');
    });
});

describe('validateSubscribers', () => {
    it('keeps valid entries and names each bad one', () => {
        const { subs, errors } = validateSubscribers([
            { token: T1, competitors: ['r.com'] },
            { token: '../evil', competitors: ['r.com'] },
            { token: T1, competitors: ['r.com'] },
            { token: T2, competitors: [] },
            null,
        ]);
        expect(subs.map((s) => s.token)).toEqual([T1]);
        expect(errors).toEqual([
            'Subscriber #2: invalid token.',
            'Subscriber #3: duplicate token.',
            'Subscriber #4: "competitors" must be a non-empty list of store URLs.',
            'Subscriber #5: not an object.',
        ]);
    });

    it('rejects a non-array response', () => {
        expect(validateSubscribers({}).errors).toEqual(['Expected a JSON array of subscribers.']);
    });
});
