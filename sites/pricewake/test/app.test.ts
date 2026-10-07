import { beforeEach, describe, expect, it } from 'vitest';
import {
    adminDigests, adminStats, adminSubscribers, digestPage, digestRss, KEEP_DIGESTS, MAX_SUBSCRIBERS,
    normalizeDomain, signup, stripeWebhook, unsubscribe, verifyStripeSignature, type Env, type KV,
} from '../lib/app';

class MemoryKV implements KV {
    data = new Map<string, string>();
    async get(k: string) { return this.data.get(k) ?? null; }
    async put(k: string, v: string) { this.data.set(k, v); }
    async delete(k: string) { this.data.delete(k); }
    async list({ prefix }: { prefix: string }) {
        return { keys: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
}

const SECRET = 's'.repeat(40);
const DAY = 86_400_000;
const WHSEC = 'whsec_test';
let env: Env & { KV: MemoryKV };
beforeEach(() => { env = { KV: new MemoryKV(), ADMIN_SECRET: SECRET }; });

const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('https://pw.test/x', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = (body?: unknown) => body === undefined
    ? new Request('https://pw.test/x', { headers: { authorization: `Bearer ${SECRET}` } })
    : post(body, { authorization: `Bearer ${SECRET}` });

async function join(over: Record<string, unknown> = {}): Promise<string> {
    const res = await signup(post({ email: 'owner@shop.com', competitors: 'https://www.Rival.com/collections/sale\nother.co.uk', ...over }), env);
    const body = await res.json() as { ok: boolean; token: string };
    expect(body.ok).toBe(true);
    return body.token;
}

describe('normalizeDomain', () => {
    it('reduces URLs to a bare domain and rejects junk', () => {
        expect(normalizeDomain(' https://WWW.Rival.com/x?y ')).toBe('rival.com');
        expect(normalizeDomain('shop.example.co.uk')).toBe('shop.example.co.uk');
        expect(normalizeDomain('localhost')).toBeNull();
        expect(normalizeDomain('not a url')).toBeNull();
    });
});

describe('signup', () => {
    it('stores a subscriber with normalized, deduplicated competitors', async () => {
        const token = await join({ competitors: 'rival.com, https://rival.com/\nother.com' });
        expect(token).toMatch(/^[a-f0-9]{32}$/);
        const sub = JSON.parse((await env.KV.get(`sub:${token}`))!);
        expect(sub).toMatchObject({ email: 'owner@shop.com', competitors: ['rival.com', 'other.com'] });
        expect(new Date(sub.trialEndsAt).getTime() - new Date(sub.createdAt).getTime()).toBe(3 * DAY);
    });

    it.each([
        [{ email: 'nope' }, /valid email/],
        [{ competitors: '' }, /at least one/],
        [{ competitors: 'rival.com\nnot a site!' }, /doesn't look like a website/],
        [{ competitors: 'a.com b.com c.com d.com e.com f.com' }, /up to 5/],
    ])('rejects bad input %#', async (over, msg) => {
        const res = await signup(post({ email: 'o@s.com', competitors: 'rival.com', ...over }), env);
        expect(res.status).toBe(400);
        expect((await res.json() as { error: string }).error).toMatch(msg);
        expect(env.KV.data.size).toBe(0);
    });

    it('silently drops bot submissions caught by the honeypot', async () => {
        const res = await signup(post({ email: 'o@s.com', competitors: 'rival.com', _gotcha: 'x' }), env);
        expect((await res.json() as { ok: boolean }).ok).toBe(true);
        expect(env.KV.data.size).toBe(0);
    });

    it('closes at capacity, counting only live subscribers', async () => {
        const live = JSON.stringify({ createdAt: new Date().toISOString(), trialEndsAt: new Date(Date.now() + DAY).toISOString() });
        const expired = JSON.stringify({ createdAt: '2026-01-01T00:00:00Z', trialEndsAt: '2026-01-04T00:00:00Z' });
        for (let i = 0; i < MAX_SUBSCRIBERS - 1; i++) env.KV.data.set(`sub:${i}`, live);
        env.KV.data.set('sub:old', expired);
        expect((await signup(post({ email: 'o@s.com', competitors: 'rival.com' }), env)).status).toBe(200);
        expect((await signup(post({ email: 'o@s.com', competitors: 'rival.com' }), env)).status).toBe(503);
    });
});

describe('admin API', () => {
    it('refuses requests without the exact secret, and when no secret is configured', async () => {
        expect((await adminSubscribers(new Request('https://pw.test/x'), env)).status).toBe(401);
        expect((await adminSubscribers(new Request('https://pw.test/x', { headers: { authorization: 'Bearer wrong' } }), env)).status).toBe(401);
        const noSecret = { KV: env.KV } as Env;
        expect((await adminSubscribers(new Request('https://pw.test/x', { headers: { authorization: 'Bearer ' } }), noSecret)).status).toBe(401);
    });

    it('lists subscribers without emails', async () => {
        const token = await join();
        expect(await (await adminSubscribers(admin(), env)).json()).toEqual([{ token, competitors: ['rival.com', 'other.co.uk'] }]);
    });

    it('only hands out live subscribers, and counts each state', async () => {
        const trial = await join();
        const paid = await join();
        await join();
        await markPaid(paid, 'sub_1');
        const later = new Date(Date.now() + 4 * DAY);
        const listed = await (await adminSubscribers(admin(), env, later)).json() as { token: string }[];
        expect(listed.map((s) => s.token)).toEqual([paid]);
        expect(listed.some((s) => s.token === trial)).toBe(false);
        expect(await (await adminStats(admin(), env, later)).json()).toEqual({ subscribers: 3, paying: 1, onTrial: 0, trialEnded: 2, canceled: 0 });
        expect(await (await adminStats(admin(), env)).json()).toMatchObject({ paying: 1, onTrial: 2 });
    });

    it('prepends digests, keeps same-day reruns, caps history, and skips unknown tokens', async () => {
        const token = await join();
        const d = (date: string) => ({ token, date, subject: `S ${date}`, html: `<p>${date}</p>` });
        const res = await adminDigests(admin({ digests: [d('2026-10-07'), { ...d('x'), token: 'f'.repeat(32) }] }), env);
        expect(await res.json()).toEqual({ saved: 1, skipped: 1 });
        await adminDigests(admin({ digests: [d('2026-10-07')] }), env);
        expect(JSON.parse((await env.KV.get(`digests:${token}`))!)).toHaveLength(2);

        for (let i = 0; i < KEEP_DIGESTS + 5; i++) await adminDigests(admin({ digests: [d(`day${i}`)] }), env);
        const list = JSON.parse((await env.KV.get(`digests:${token}`))!);
        expect(list).toHaveLength(KEEP_DIGESTS);
        expect(list[0].date).toBe(`day${KEEP_DIGESTS + 4}`);
    });
});

async function stripeEvent(event: unknown, secret = WHSEC, t = Math.floor(Date.now() / 1000)) {
    const payload = JSON.stringify(event);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`)));
    const sig = [...mac].map((x) => x.toString(16).padStart(2, '0')).join('');
    return new Request('https://pw.test/api/stripe', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
}
async function markPaid(token: string, subscription: string) {
    env.STRIPE_WEBHOOK_SECRET = WHSEC;
    const res = await stripeWebhook(await stripeEvent({ type: 'checkout.session.completed', data: { object: { client_reference_id: token, customer: 'cus_1', subscription } } }), env);
    expect(res.status).toBe(200);
}
const subOf = async (token: string) => JSON.parse((await env.KV.get(`sub:${token}`))!);

describe('Stripe webhook', () => {
    it('rejects bad, stale, or missing signatures', async () => {
        env.STRIPE_WEBHOOK_SECRET = WHSEC;
        expect((await stripeWebhook(await stripeEvent({ type: 'x', data: { object: {} } }, 'whsec_other'), env)).status).toBe(400);
        expect((await stripeWebhook(await stripeEvent({ type: 'x', data: { object: {} } }, WHSEC, 1000), env)).status).toBe(400);
        expect((await stripeWebhook(new Request('https://pw.test', { method: 'POST', body: '{}' }), env)).status).toBe(400);
        expect(await verifyStripeSignature('p', 'garbage', WHSEC)).toBe(false);
        delete env.STRIPE_WEBHOOK_SECRET;
        expect((await stripeWebhook(await stripeEvent({ type: 'x', data: { object: {} } }), env)).status).toBe(503);
    });

    it('activates on checkout, and stops on cancellation', async () => {
        const token = await join();
        await markPaid(token, 'sub_9');
        expect(await subOf(token)).toMatchObject({ status: 'active', stripeCustomer: 'cus_1', stripeSubscription: 'sub_9' });

        await stripeWebhook(await stripeEvent({ type: 'customer.subscription.updated', data: { object: { id: 'sub_9', status: 'past_due' } } }), env);
        expect((await subOf(token)).status).toBe('active');
        await stripeWebhook(await stripeEvent({ type: 'customer.subscription.deleted', data: { object: { id: 'sub_9', status: 'canceled' } } }), env);
        expect((await subOf(token)).status).toBe('canceled');
        expect(await (await adminSubscribers(admin(), env)).json()).toEqual([]);

        await stripeWebhook(await stripeEvent({ type: 'customer.subscription.updated', data: { object: { id: 'sub_9', status: 'active' } } }), env);
        expect((await subOf(token)).status).toBe('active');
    });

    it('ignores events for unknown subscribers', async () => {
        env.STRIPE_WEBHOOK_SECRET = WHSEC;
        const res = await stripeWebhook(await stripeEvent({ type: 'checkout.session.completed', data: { object: { client_reference_id: 'f'.repeat(32) } } }), env);
        expect(await res.json()).toMatchObject({ received: true, ignored: expect.any(String) });
    });
});

describe('subscriber pages', () => {
    it('shows trial time left, a checkout link once the trial ends, and nothing once paid', async () => {
        env.STRIPE_PAYMENT_LINK = 'https://buy.stripe.com/test_abc';
        const token = await join();
        const page = async (at = new Date()) => (await digestPage(env, token, 'https://pw.test', at)).text();
        expect(await page()).toContain('Free trial: 3 days left');
        expect(await page()).toContain(`https://buy.stripe.com/test_abc?client_reference_id=${token}&amp;prefilled_email=owner%40shop.com`);
        expect(await page(new Date(Date.now() + 2.5 * DAY))).toMatch(/Free trial: \d+ hours left/);
        expect(await page(new Date(Date.now() + 4 * DAY))).toContain('Your free trial has ended');
        await markPaid(token, 'sub_2');
        const paid = await page(new Date(Date.now() + 4 * DAY));
        expect(paid).not.toContain('Free trial');
        expect(paid).not.toContain('buy.stripe.com');
    });

    it('says checkout opens shortly when no payment link is configured', async () => {
        const token = await join();
        expect(await (await digestPage(env, token, 'https://pw.test', new Date(Date.now() + 4 * DAY))).text()).toContain('Checkout opens shortly');
    });

    it('shows a waiting message before the first digest, then the digests', async () => {
        const token = await join();
        expect(await (await digestPage(env, token, 'https://pw.test')).text()).toContain('Your first digest is on its way');

        await adminDigests(admin({ digests: [{ token, date: '2026-10-07', subject: '3 changes', html: '<p>"drop" & more</p>' }] }), env);
        const page = await (await digestPage(env, token, 'https://pw.test')).text();
        expect(page).toContain('<summary>3 changes</summary>');
        expect(page).toContain('srcdoc="&lt;base target=&quot;_blank&quot;&gt;&lt;p&gt;&quot;drop&quot; &amp; more');
        expect(page).toContain('https://pw.test/d/' + token + '/rss');
    });

    it('serves RSS with the digest as CDATA', async () => {
        const token = await join();
        await adminDigests(admin({ digests: [{ token, date: 'd', subject: 'A & B', html: '<b>x]]>y</b>' }] }), env);
        const xml = await (await digestRss(env, token, 'https://pw.test')).text();
        expect(xml).toContain('<title>A &amp; B</title>');
        expect(xml).toContain('<![CDATA[<b>x]]]]><![CDATA[>y</b>]]>');
    });

    it('404s for unknown or malformed tokens', async () => {
        expect((await digestPage(env, 'f'.repeat(32), 'https://pw.test')).status).toBe(404);
        expect((await digestPage(env, '../sub:x', 'https://pw.test')).status).toBe(404);
        expect((await digestRss(env, 'nope', 'https://pw.test')).status).toBe(404);
    });

    it('unsubscribe deletes the sign-up and its digests', async () => {
        const token = await join();
        await adminDigests(admin({ digests: [{ token, date: 'd', subject: 's', html: 'h' }] }), env);
        expect((await unsubscribe(post({ token }), env)).status).toBe(200);
        expect(env.KV.data.size).toBe(0);
        expect((await unsubscribe(post({ token }), env)).status).toBe(404);
    });
});
