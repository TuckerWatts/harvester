// Digest run logic: check each competitor store once, diff against its last snapshot,
// and render one digest per subscriber. State goes through `StateStore` and HTTP through
// `fetchFn`, so tests can run it in memory against a fake web.

import { diffSnapshots, toSnapshot, type Snapshot } from './shopify/diff.js';
import { normalizeProduct } from './shopify/normalize.js';
import { normalizeStoreUrl, ShopifyClient, type FetchFn } from './shopify/shopify.js';
import { StoreError, type ProductRecord } from './shopify/types.js';
import { countChanges, renderDigest, type StoreResult } from './render.js';

export interface Subscriber {
    token: string;
    competitors: string[];
}

/** Per-store state that survives between runs. */
export interface StateStore {
    getSnapshot(key: string): Promise<Snapshot | null>;
    putSnapshot(key: string, snap: Snapshot): Promise<void>;
    /** Set when the last run saw a suspicious catalog drop for this store. */
    getShrink(key: string): Promise<boolean>;
    setShrink(key: string, on: boolean): Promise<void>;
}

export interface RunOptions {
    state: StateStore;
    now: string;
    fetchFn?: FetchFn;
    delayMs?: number;
    sleep?: (ms: number) => Promise<void>;
    log?: (msg: string) => void;
}

export interface Digest {
    token: string;
    date: string;
    subject: string;
    html: string;
    changes: number;
}

/**
 * A catalog that shrinks below this share of the last snapshot is treated as a glitch
 * once; if the next run sees the same smaller catalog, it is accepted.
 */
const SHRINK_RATIO = 0.5;

/** Stable key for a store as typed: "https://WWW.Rival.com/x" and "rival.com" are the same store. */
export function storeKey(input: string): string {
    return new URL(normalizeStoreUrl(input)).hostname.replace(/^www\./, '');
}

export function validateSubscribers(raw: unknown): { subs: Subscriber[]; errors: string[] } {
    if (!Array.isArray(raw)) return { subs: [], errors: ['Expected a JSON array of subscribers.'] };
    const subs: Subscriber[] = [];
    const errors: string[] = [];
    const tokens = new Set<string>();
    raw.forEach((s: Partial<Subscriber> | null, i) => {
        const where = `Subscriber #${i + 1}`;
        if (!s || typeof s !== 'object') return void errors.push(`${where}: not an object.`);
        if (typeof s.token !== 'string' || !/^[a-f0-9]{32}$/.test(s.token)) return void errors.push(`${where}: invalid token.`);
        if (tokens.has(s.token)) return void errors.push(`${where}: duplicate token.`);
        if (!Array.isArray(s.competitors) || !s.competitors.length || !s.competitors.every((c) => typeof c === 'string')) {
            return void errors.push(`${where}: "competitors" must be a non-empty list of store URLs.`);
        }
        tokens.add(s.token);
        subs.push({ token: s.token, competitors: s.competitors });
    });
    return { subs, errors };
}

/** Checks one store (by key) and updates its snapshot. Never throws for store problems. */
export async function checkStore(key: string, opts: RunOptions): Promise<StoreResult> {
    const fail = (error: string, name: string | null = null, productCount = 0): StoreResult =>
        ({ domain: key, name, changes: [], baseline: false, productCount, error });
    const client = new ShopifyClient(`https://${key}`, {
        fetchFn: opts.fetchFn, delayMs: opts.delayMs, sleep: opts.sleep,
        log: (m) => opts.log?.(`  [${key}] ${m}`),
    });
    try {
        const store = await client.probe();
        const products: ProductRecord[] = [];
        for await (const page of client.products()) {
            for (const p of page) products.push(normalizeProduct(p, store, opts.now, { includeDescription: false }));
        }
        // A truncated walk would report the unseen tail as removed; keep the old snapshot instead.
        if (client.truncated) return fail('catalog too large to check fully', store.name, products.length);

        const prev = await opts.state.getSnapshot(key);
        const prevCount = prev ? Object.keys(prev.products).length : 0;
        if (prev && products.length < prevCount * SHRINK_RATIO) {
            if (!(await opts.state.getShrink(key))) {
                await opts.state.setShrink(key, true);
                return fail(
                    `catalog dropped from ${prevCount} to ${products.length} products; treating it as a glitch and checking again next run`,
                    store.name, products.length,
                );
            }
            // Second run in a row with the smaller catalog: accept it as real.
        }
        if (await opts.state.getShrink(key)) await opts.state.setShrink(key, false);

        const next = toSnapshot(products, opts.now);
        await opts.state.putSnapshot(key, next);
        return {
            domain: key,
            name: store.name,
            changes: prev ? diffSnapshots(prev, next, store, opts.now) : [],
            baseline: !prev,
            productCount: products.length,
            error: null,
        };
    } catch (e) {
        return fail(e instanceof StoreError ? e.message : `unexpected error: ${(e as Error).message}`);
    }
}

export async function runDigest(subs: Subscriber[], opts: RunOptions): Promise<Digest[]> {
    // Group inputs by store key so each store is fetched and diffed exactly once per run;
    // checking it twice would diff against the snapshot this run just wrote.
    const keyOf = new Map<string, string | Error>();
    for (const input of subs.flatMap((s) => s.competitors)) {
        if (keyOf.has(input)) continue;
        try {
            keyOf.set(input, storeKey(input));
        } catch (e) {
            keyOf.set(input, e as Error);
        }
    }
    const results = new Map<string, StoreResult>();
    for (const key of new Set(keyOf.values())) {
        if (typeof key !== 'string') continue;
        opts.log?.(`Checking ${key}`);
        results.set(key, await checkStore(key, opts));
    }

    const date = opts.now.slice(0, 10);
    return subs.map((sub) => {
        const stores = sub.competitors.map((input): StoreResult => {
            const key = keyOf.get(input)!;
            if (typeof key === 'string') return results.get(key)!;
            return { domain: input, name: null, changes: [], baseline: false, productCount: 0, error: key.message };
        });
        const { subject, html } = renderDigest(stores, date);
        return { token: sub.token, date, subject, html, changes: countChanges(stores) };
    });
}
