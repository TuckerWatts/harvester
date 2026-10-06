import { beforeEach, describe, expect, it } from 'vitest';
import {
    adminDigests, adminStats, adminSubscribers, digestPage, digestRss, KEEP_DIGESTS, MAX_SUBSCRIBERS,
    normalizeDomain, signup, unsubscribe, type Env, type KV,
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
let env: Env & { KV: MemoryKV };
beforeEach(() => { env = { KV: new MemoryKV(), ADMIN_SECRET: SECRET }; });

const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Request('https://pw.test/x', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const admin = (body?: unknown) => body === undefined
    ? new Request('https://pw.test/x', { headers: { authorization: `Bearer ${SECRET}` } })
    : post(body, { authorization: `Bearer ${SECRET}` });

async function join(over: Record<string, unknown> = {}): Promise<string> {
    const res = await signup(post({ email: 'owner@shop.com', competitors: 'https://www.Rival.com/collections/sale\nother.co.uk', would_pay: 'yes', ...over }), env);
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
        expect(sub).toMatchObject({ email: 'owner@shop.com', competitors: ['rival.com', 'other.com'], wouldPay: 'yes' });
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

    it('closes when the beta is full', async () => {
        for (let i = 0; i < MAX_SUBSCRIBERS; i++) env.KV.data.set(`sub:${i}`, '{}');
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

    it('counts sign-ups and pricing answers', async () => {
        await join();
        await join({ would_pay: 'maybe' });
        await join({ would_pay: undefined });
        expect(await (await adminStats(admin(), env)).json()).toEqual({ subscribers: 3, wouldPay: { yes: 1, maybe: 1, no: 0, unanswered: 1 } });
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

describe('subscriber pages', () => {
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
