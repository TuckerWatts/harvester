import { beforeEach, describe, expect, it } from 'vitest';
import { adminSubscribers, type Env, type KV } from '../lib/app';
import {
    MAX_PLAN_REFRESH, planUrl, refreshShopPlans, shopifyAppPage, shopifySaveCompetitors, shopifyState, shopifyWebhook, verifySessionToken, verifyWebhook,
    type ShopifyDeps,
} from '../lib/shopify';

class MemoryKV implements KV {
    data = new Map<string, string>();
    async get(k: string) { return this.data.get(k) ?? null; }
    async put(k: string, v: string) { this.data.set(k, v); }
    async delete(k: string) { this.data.delete(k); }
    async list({ prefix }: { prefix: string }) {
        return { keys: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
}

const KEY = 'client-id-123';
const SECRET = 'shpss_secret';
const ADMIN = 'a'.repeat(40);
const SHOP = 'cool-shop.myshopify.com';
const NOW = new Date('2026-10-07T12:00:00Z');
let env: Env & { KV: MemoryKV };
beforeEach(() => {
    env = { KV: new MemoryKV(), ADMIN_SECRET: ADMIN, SHOPIFY_API_KEY: KEY, SHOPIFY_API_SECRET: SECRET, SHOPIFY_APP_HANDLE: 'pricewake' };
});

const b64url = (b: Uint8Array | string) => btoa(typeof b === 'string' ? b : String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function mac(secret: string, data: string) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)));
}
async function jwt(over: Record<string, unknown> = {}, secret = SECRET, alg = 'HS256') {
    const t = NOW.getTime() / 1000;
    const claims = { iss: `https://${SHOP}/admin`, dest: `https://${SHOP}`, aud: KEY, sub: '1', exp: t + 60, nbf: t - 5, iat: t - 5, jti: 'x', sid: 'y', ...over };
    const h = b64url(JSON.stringify({ alg, typ: 'JWT' }));
    const p = b64url(JSON.stringify(claims));
    return `${h}.${p}.${b64url(await mac(secret, `${h}.${p}`))}`;
}
const GID = 'gid://shopify/Shop/42';
const deps = (plan: boolean | null): ShopifyDeps => ({ shopGid: async () => GID, hasActivePlan: async () => plan });
const noPlan = deps(false);
const hasPlan = deps(true);

async function call(path: string, token: string | null, body?: unknown) {
    const headers: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    return new Request(`https://pw.test${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
async function hook(topic: string, payload: unknown, shop = SHOP, secret = SECRET) {
    const body = JSON.stringify(payload);
    const sig = btoa(String.fromCharCode(...(await mac(secret, body))));
    return new Request('https://pw.test/shopify/webhooks', {
        method: 'POST', body,
        headers: { 'x-shopify-hmac-sha256': sig, 'x-shopify-topic': topic, 'x-shopify-shop-domain': shop },
    });
}
const tokenAt = (now: Date) => jwt({ exp: now.getTime() / 1000 + 60, nbf: now.getTime() / 1000 - 5 });
const state = async (d = noPlan, now = NOW) => (await shopifyState(await call('/shopify/api/state', await tokenAt(now)), env, now, d)).json() as Promise<Record<string, any>>;
const record = () => JSON.parse([...env.KV.data.entries()].find(([k]) => k.startsWith('sub:'))![1]) as Record<string, any>;

describe('verifySessionToken', () => {
    it('accepts a valid token and returns the shop', async () => {
        expect(await verifySessionToken(await jwt(), KEY, SECRET, NOW)).toBe(SHOP);
    });
    it('rejects forged, expired, other-app, non-HS256 and mismatched tokens', async () => {
        expect(await verifySessionToken(await jwt({}, 'wrong'), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({ exp: NOW.getTime() / 1000 - 60 }), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({ nbf: NOW.getTime() / 1000 + 60 }), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({ aud: 'other' }), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({}, SECRET, 'none'), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({ dest: 'https://evil.myshopify.com' }), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken(await jwt({ iss: 'https://evil.com/admin', dest: 'https://evil.com' }), KEY, SECRET, NOW)).toBeNull();
        expect(await verifySessionToken('garbage', KEY, SECRET, NOW)).toBeNull();
    });
});

describe('verifyWebhook', () => {
    it('checks the base64 HMAC of the raw body', async () => {
        const sig = btoa(String.fromCharCode(...(await mac(SECRET, '{"a":1}'))));
        expect(await verifyWebhook('{"a":1}', sig, SECRET)).toBe(true);
        expect(await verifyWebhook('{"a":2}', sig, SECRET)).toBe(false);
        expect(await verifyWebhook('{"a":1}', 'not base64!!', SECRET)).toBe(false);
    });
});

describe('admin page API', () => {
    it('rejects requests without a valid session token', async () => {
        expect((await shopifyState(await call('/shopify/api/state', null), env, NOW, noPlan)).status).toBe(401);
        expect((await shopifyState(await call('/shopify/api/state', await jwt({}, 'bad')), env, NOW, noPlan)).status).toBe(401);
    });

    it('creates the shop on first load, with no plan until one is chosen', async () => {
        const s = await state();
        expect(s).toMatchObject({ shop: SHOP, competitors: [], plan: 'none', digests: [] });
        expect(s.planUrl).toBe('https://admin.shopify.com/store/cool-shop/charges/pricewake/pricing_plans');
        expect([...env.KV.data.keys()].filter((k) => k.startsWith('sub:'))).toHaveLength(1);
        await state(); // second load reuses the record
        expect([...env.KV.data.keys()].filter((k) => k.startsWith('sub:'))).toHaveLength(1);
    });

    it('checks the plan with Shopify on load and caches it', async () => {
        expect((await state(noPlan)).plan).toBe('none');
        expect((await state(hasPlan)).plan).toBe('active'); // came back from the plan page
        expect(record().shopGid).toBe(GID);
        expect((await state(noPlan)).plan).toBe('active'); // within the cache window
        const later = new Date(NOW.getTime() + 21 * 3_600_000);
        expect((await state(noPlan, later)).plan).toBe('canceled');
        expect((await state(deps(null), later)).plan).toBe('canceled'); // Shopify unreachable: keep last status
    });

    it('saves competitors and validates them', async () => {
        const save = async (competitors: string) => shopifySaveCompetitors(await call('/shopify/api/competitors', await jwt(), { competitors }), env, NOW);
        const ok = await (await save('https://www.Rival.com/x\nother.co')).json() as { ok: boolean; competitors: string[] };
        expect(ok).toEqual({ ok: true, competitors: ['rival.com', 'other.co'] });
        expect((await save('a.com b.com c.com d.com e.com f.com')).status).toBe(400);
        expect((await save('not a domain')).status).toBe(400);
        expect((await save(SHOP)).status).toBe(400);
        expect((await state()).competitors).toEqual(['rival.com', 'other.co']);
    });

    it('feeds the digest Actor only shops with an active plan and at least one competitor', async () => {
        const list = async () => (await adminSubscribers(new Request('https://pw.test', { headers: { authorization: `Bearer ${ADMIN}` } }), env, NOW)).json() as Promise<unknown[]>;
        await shopifySaveCompetitors(await call('/shopify/api/competitors', await jwt(), { competitors: 'rival.com' }), env, NOW);
        expect(await list()).toHaveLength(0); // no plan
        await state(hasPlan);
        expect(await list()).toHaveLength(1);
        await shopifySaveCompetitors(await call('/shopify/api/competitors', await jwt(), { competitors: '' }), env, NOW);
        expect(await list()).toHaveLength(0); // nothing to check
    });
});

describe('webhooks', () => {
    it('rejects bad signatures', async () => {
        expect((await shopifyWebhook(await hook('app/uninstalled', {}, SHOP, 'wrong'), env)).status).toBe(401);
    });

    it('deletes everything on uninstall and shop redact', async () => {
        for (const topic of ['app/uninstalled', 'shop/redact']) {
            await state();
            await env.KV.put(`shop-token:${SHOP}`, 'shpat_x');
            expect((await shopifyWebhook(await hook(topic, {}), env)).status).toBe(200);
            expect([...env.KV.data.keys()]).toEqual([]);
        }
    });

    it('acknowledges customer privacy requests (no customer data stored)', async () => {
        await state();
        const before = [...env.KV.data.keys()];
        for (const topic of ['customers/data_request', 'customers/redact']) {
            expect((await shopifyWebhook(await hook(topic, { customer: { id: 1 } }), env)).status).toBe(200);
        }
        expect([...env.KV.data.keys()]).toEqual(before);
    });
});

describe('refreshShopPlans', () => {
    it('re-checks stale active shops and drops canceled ones', async () => {
        await state(hasPlan);
        expect(await refreshShopPlans(env, NOW, noPlan)).toBe(0); // fresh
        const later = new Date(NOW.getTime() + 21 * 3_600_000);
        expect(await refreshShopPlans(env, later, deps(null))).toBe(1);
        expect(record().status).toBe('active'); // unreachable: unchanged
        expect(await refreshShopPlans(env, later, noPlan)).toBe(1);
        expect(record().status).toBe('canceled');
        expect(await refreshShopPlans(env, later, noPlan)).toBe(0); // only active shops are re-checked
    });
    it('caps checks per run', async () => {
        for (let i = 0; i < MAX_PLAN_REFRESH + 5; i++) {
            await env.KV.put(`sub:${i}`, JSON.stringify({ token: String(i), shop: `s${i}.myshopify.com`, shopGid: GID, status: 'active', competitors: [], createdAt: '' }));
        }
        let calls = 0;
        await refreshShopPlans(env, NOW, { shopGid: async () => GID, hasActivePlan: async () => (calls++, true) });
        expect(calls).toBe(MAX_PLAN_REFRESH);
    });
});

describe('app page', () => {
    it('loads App Bridge with the API key and only allows framing by the shop and admin', () => {
        const res = shopifyAppPage(new Request(`https://pw.test/shopify?shop=${SHOP}&host=abc`), env);
        expect(res.headers.get('content-security-policy')).toBe(`frame-ancestors https://${SHOP} https://admin.shopify.com;`);
        return res.text().then((body) => {
            expect(body).toContain(`<meta name="shopify-api-key" content="${KEY}">`);
            expect(body).toContain('https://cdn.shopify.com/shopifycloud/app-bridge.js');
        });
    });
    it('ignores a bogus shop parameter in the CSP', () => {
        const res = shopifyAppPage(new Request('https://pw.test/shopify?shop=evil.com%20*'), env);
        expect(res.headers.get('content-security-policy')).toBe('frame-ancestors https://admin.shopify.com;');
    });
    it('builds the plan page URL from the store handle', () => {
        expect(planUrl(env, 'abc-1.myshopify.com')).toBe('https://admin.shopify.com/store/abc-1/charges/pricewake/pricing_plans');
    });
});
