// Pricewake site backend: sign-ups, private digest pages, RSS, and the admin API the
// daily digest Actor (actors/pricewake-digest) uses. Handlers are plain functions of
// (request, env) so tests can call them without the Pages runtime.

/** The subset of Workers KV this app uses. */
export interface KV {
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
    list(opts: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export interface Env {
    KV: KV;
    ADMIN_SECRET?: string;
    /** Stripe Payment Link for the monthly plan (https://buy.stripe.com/...). */
    STRIPE_PAYMENT_LINK?: string;
    /** Signing secret of the Stripe webhook endpoint pointed at /api/stripe (whsec_...). */
    STRIPE_WEBHOOK_SECRET?: string;
    /** Shopify app client ID (public; also the App Bridge api key). */
    SHOPIFY_API_KEY?: string;
    /** Shopify app client secret: signs session tokens and webhooks. */
    SHOPIFY_API_SECRET?: string;
    /** App handle from the Partner Dashboard, used in the managed-pricing plan page URL. */
    SHOPIFY_APP_HANDLE?: string;
    /** Numeric app ID (gid://shopify/App/N) for Partner API plan checks. */
    SHOPIFY_APP_ID?: string;
    /** Partner organization ID and Partner API token ("Manage apps") for plan checks. */
    SHOPIFY_PARTNER_ORG_ID?: string;
    SHOPIFY_PARTNER_TOKEN?: string;
}

export interface Subscriber {
    token: string;
    email: string;
    store: string | null;
    competitors: string[];
    /** Survey answer from the old free-beta form; no longer collected. */
    wouldPay?: 'yes' | 'maybe' | 'no' | null;
    currentTool: string | null;
    createdAt: string;
    /** Missing on sign-ups from before trials existed; treated as createdAt + TRIAL_DAYS. */
    trialEndsAt?: string;
    /** 'active' = paying. Absent = on trial (or trial over). */
    status?: 'active' | 'canceled';
    stripeCustomer?: string;
    stripeSubscription?: string;
    /** Set for Shopify App installs (shop.myshopify.com); billing then runs through Shopify, not Stripe. */
    shop?: string;
    /** gid://shopify/Shop/N, needed for Partner API plan checks. */
    shopGid?: string;
    /** Last successful plan check against Shopify. */
    planCheckedAt?: string;
}

export interface StoredDigest {
    date: string;
    subject: string;
    html: string;
    createdAt: string;
}

export const MAX_COMPETITORS = 5;
/** Capacity cap on live (trial or paying) subscribers: keeps the daily run within quotas. */
export const MAX_SUBSCRIBERS = 200;
export const TRIAL_DAYS = 3;
export const PRICE_LABEL = '$12/month';
export const DAY_MS = 86_400_000;
/** Digests kept per subscriber (newest first). */
export const KEEP_DIGESTS = 30;

export const subKey = (t: string) => `sub:${t}`;
export const digestKey = (t: string) => `digests:${t}`;
const stripeSubKey = (id: string) => `stripe-sub:${id}`;
const TOKEN_RE = /^[a-f0-9]{32}$/;

export const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
export const html = (body: string, status = 200) =>
    new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function newToken(): string {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** "https://WWW.Rival.com/collections/x" -> "rival.com"; null when it isn't a plausible domain. */
export function normalizeDomain(input: string): string | null {
    const t = input.trim();
    if (!t || t.length > 200) return null;
    try {
        const u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
        const host = u.hostname.toLowerCase().replace(/^www\./, '');
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
    } catch {
        return null;
    }
}

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export async function readSub(env: Env, token: string): Promise<Subscriber | null> {
    if (!TOKEN_RE.test(token)) return null;
    const raw = await env.KV.get(subKey(token));
    return raw ? (JSON.parse(raw) as Subscriber) : null;
}

export async function readDigests(env: Env, token: string): Promise<StoredDigest[]> {
    const raw = await env.KV.get(digestKey(token));
    return raw ? (JSON.parse(raw) as StoredDigest[]) : [];
}

export function trialEnd(sub: Subscriber): Date {
    return sub.trialEndsAt ? new Date(sub.trialEndsAt) : new Date(new Date(sub.createdAt).getTime() + TRIAL_DAYS * DAY_MS);
}

/** Paying, or still inside the free trial. Only these get new digests. */
export function isLive(sub: Subscriber, now: Date): boolean {
    if (sub.status === 'active') return true;
    // Shopify installs get their trial from Shopify's billing, so they're live only once a plan is active.
    if (sub.shop) return false;
    if (sub.status === 'canceled') return false;
    return now < trialEnd(sub);
}

function checkoutUrl(env: Env, sub: Subscriber): string | null {
    if (!env.STRIPE_PAYMENT_LINK) return null;
    const u = new URL(env.STRIPE_PAYMENT_LINK);
    u.searchParams.set('client_reference_id', sub.token);
    u.searchParams.set('prefilled_email', sub.email);
    return u.toString();
}

export async function readAllSubs(env: Env): Promise<Subscriber[]> {
    const subs: Subscriber[] = [];
    for (const name of await listSubKeys(env)) {
        const raw = await env.KV.get(name);
        if (raw) subs.push(JSON.parse(raw) as Subscriber);
    }
    return subs;
}

async function listSubKeys(env: Env): Promise<string[]> {
    const names: string[] = [];
    let cursor: string | undefined;
    do {
        const page = await env.KV.list({ prefix: 'sub:', cursor });
        names.push(...page.keys.map((k) => k.name));
        cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return names;
}

// ---------- public API ----------

export async function signup(request: Request, env: Env, now = new Date()): Promise<Response> {
    let body: Record<string, unknown>;
    try {
        body = (await request.json()) as Record<string, unknown>;
    } catch {
        return json({ ok: false, error: 'Invalid request.' }, 400);
    }
    // Honeypot: bots fill every field. Pretend it worked.
    if (str(body._gotcha, 10)) return json({ ok: true, token: newToken() });

    const email = str(body.email, 254);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);

    const rawList = typeof body.competitors === 'string' ? body.competitors.split(/[\s,]+/) : [];
    const domains = [...new Set(rawList.filter((s) => s.trim()).map(normalizeDomain))];
    if (domains.includes(null)) return json({ ok: false, error: 'One of the competitor addresses doesn\'t look like a website (example: rivalbrand.com).' }, 400);
    if (!domains.length) return json({ ok: false, error: 'Add at least one competitor store.' }, 400);
    if (domains.length > MAX_COMPETITORS) return json({ ok: false, error: `You can watch up to ${MAX_COMPETITORS} competitor stores.` }, 400);

    if ((await readAllSubs(env)).filter((s) => isLive(s, now)).length >= MAX_SUBSCRIBERS) {
        return json({ ok: false, error: 'We\'re at capacity right now. Please check back in a few days.' }, 503);
    }

    const sub: Subscriber = {
        token: newToken(),
        email,
        store: str(body.store, 200),
        competitors: domains as string[],
        currentTool: str(body.current_tool, 500),
        createdAt: now.toISOString(),
        trialEndsAt: new Date(now.getTime() + TRIAL_DAYS * DAY_MS).toISOString(),
    };
    await env.KV.put(subKey(sub.token), JSON.stringify(sub));
    return json({ ok: true, token: sub.token });
}

export async function unsubscribe(request: Request, env: Env): Promise<Response> {
    const body = (await request.json().catch(() => ({}))) as { token?: unknown };
    const token = typeof body.token === 'string' ? body.token : '';
    if (!(await readSub(env, token))) return json({ ok: false, error: 'Not found.' }, 404);
    await env.KV.delete(subKey(token));
    await env.KV.delete(digestKey(token));
    // A paying customer still has to cancel billing in Stripe; the receipt email links to it.
    return json({ ok: true });
}

// ---------- admin API (used by the digest Actor) ----------

export function authorized(request: Request, env: Env): boolean {
    const want = env.ADMIN_SECRET;
    const got = request.headers.get('authorization') ?? '';
    if (!want || want.length < 32) return false;
    const expected = `Bearer ${want}`;
    if (got.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}

/** Subscribers due a digest today (paying or on trial), without emails. */
export async function adminSubscribers(request: Request, env: Env, now = new Date()): Promise<Response> {
    if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
    // Shopify installs can be live before they've added a competitor; there's nothing to check yet.
    const subs = (await readAllSubs(env)).filter((s) => isLive(s, now) && s.competitors.length);
    return json(subs.map(({ token, competitors }) => ({ token, competitors })));
}

/** Aggregate sign-up numbers for the go/no-go decision. No emails. */
export async function adminStats(request: Request, env: Env, now = new Date()): Promise<Response> {
    if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
    const counts = { subscribers: 0, paying: 0, onTrial: 0, trialEnded: 0, canceled: 0 };
    for (const s of await readAllSubs(env)) {
        counts.subscribers++;
        if (s.status === 'active') counts.paying++;
        else if (s.status === 'canceled') counts.canceled++;
        else if (isLive(s, now)) counts.onTrial++;
        else counts.trialEnded++;
    }
    return json(counts);
}

export async function adminDigests(request: Request, env: Env, now = new Date()): Promise<Response> {
    if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
    const body = (await request.json().catch(() => null)) as { digests?: unknown } | null;
    if (!body || !Array.isArray(body.digests)) return json({ error: 'expected {digests: [...]}' }, 400);
    let saved = 0;
    let skipped = 0;
    for (const d of body.digests as Record<string, unknown>[]) {
        const token = typeof d?.token === 'string' ? d.token : '';
        if (!(await readSub(env, token)) || typeof d.html !== 'string' || typeof d.subject !== 'string' || typeof d.date !== 'string') {
            skipped++; // unsubscribed since the run started, or malformed
            continue;
        }
        // Prepend, never replace: a second run on the same day keeps the earlier digest.
        const list = await readDigests(env, token);
        list.unshift({ date: d.date, subject: d.subject, html: d.html, createdAt: now.toISOString() });
        await env.KV.put(digestKey(token), JSON.stringify(list.slice(0, KEEP_DIGESTS)));
        saved++;
    }
    return json({ saved, skipped });
}

// ---------- Stripe webhook ----------

const enc = new TextEncoder();

/** Verifies a Stripe-Signature header (v1 HMAC-SHA256 over "t.payload"), rejecting stale timestamps. */
export async function verifyStripeSignature(payload: string, header: string, secret: string, now = new Date(), toleranceSec = 300): Promise<boolean> {
    const parts = header.split(',').map((p) => p.split('='));
    const t = parts.find(([k]) => k === 't')?.[1];
    const sigs = parts.filter(([k, v]) => k === 'v1' && v).map(([, v]) => v as string);
    if (!t || !sigs.length || !/^\d+$/.test(t)) return false;
    if (Math.abs(now.getTime() / 1000 - Number(t)) > toleranceSec) return false;
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${t}.${payload}`)));
    const expected = [...mac].map((x) => x.toString(16).padStart(2, '0')).join('');
    return sigs.some((sig) => {
        if (sig.length !== expected.length) return false;
        let diff = 0;
        for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
        return diff === 0;
    });
}

export async function writeSub(env: Env, sub: Subscriber): Promise<void> {
    await env.KV.put(subKey(sub.token), JSON.stringify(sub));
}

/**
 * Stripe events that turn a trial into a paying subscription and back off again.
 * The Payment Link carries the subscriber token as client_reference_id.
 */
export async function stripeWebhook(request: Request, env: Env, now = new Date()): Promise<Response> {
    if (!env.STRIPE_WEBHOOK_SECRET) return json({ error: 'not configured' }, 503);
    const payload = await request.text();
    if (!(await verifyStripeSignature(payload, request.headers.get('stripe-signature') ?? '', env.STRIPE_WEBHOOK_SECRET, now))) {
        return json({ error: 'bad signature' }, 400);
    }
    const event = JSON.parse(payload) as { type: string; data: { object: Record<string, unknown> } };
    const obj = event.data.object;

    if (event.type === 'checkout.session.completed') {
        const sub = await readSub(env, String(obj.client_reference_id ?? ''));
        if (!sub) return json({ received: true, ignored: 'unknown client_reference_id' });
        sub.status = 'active';
        if (typeof obj.customer === 'string') sub.stripeCustomer = obj.customer;
        if (typeof obj.subscription === 'string') {
            sub.stripeSubscription = obj.subscription;
            await env.KV.put(stripeSubKey(obj.subscription), sub.token);
        }
        await writeSub(env, sub);
    } else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
        const token = await env.KV.get(stripeSubKey(String(obj.id ?? '')));
        const sub = token ? await readSub(env, token) : null;
        if (!sub) return json({ received: true, ignored: 'unknown subscription' });
        const live = event.type === 'customer.subscription.updated' && ['active', 'trialing', 'past_due'].includes(String(obj.status));
        sub.status = live ? 'active' : 'canceled';
        await writeSub(env, sub);
    }
    return json({ received: true });
}

// ---------- subscriber pages ----------

export const PAGE_CSS = `:root{--bg:#fbfaf7;--card:#fff;--ink:#16181d;--muted:#5d6370;--line:#e6e3dc;--accent:#0f7a55;--accent-ink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1b1e23;--ink:#eceae5;--muted:#a3a8b2;--line:#2c3037;--accent:#3fbf8c;--accent-ink:#08130e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,sans-serif}
.wrap{max-width:760px;margin:0 auto;padding:24px 16px 64px}a{color:var(--accent)}
.logo{font-weight:700;font-size:19px;letter-spacing:-.02em}.logo span{color:var(--accent)}
.muted{color:var(--muted);font-size:14px}.box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:16px 0}
details{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:12px 0}summary{cursor:pointer;padding:14px 18px;font-weight:600}
iframe{width:100%;height:640px;border:0;border-top:1px solid var(--line);background:#fff;border-radius:0 0 12px 12px}
button{font:inherit;background:none;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 12px;cursor:pointer}
.btn{display:inline-block;background:var(--accent);color:var(--accent-ink);font-weight:600;padding:10px 18px;border-radius:9px;text-decoration:none}
.warn{border-color:var(--accent)}`;

function planBanner(env: Env, sub: Subscriber, now: Date): string {
    if (sub.status === 'active') return '';
    const pay = checkoutUrl(env, sub);
    const cta = pay
        ? `<p style="margin:12px 0 0"><a class="btn" href="${esc(pay)}">Subscribe for ${PRICE_LABEL}</a> <span class="muted">Cancel any time.</span></p>`
        : `<p class="muted" style="margin:8px 0 0">Checkout opens shortly; your digests and settings are kept until then.</p>`;
    if (sub.status === 'canceled') {
        return `<div class="box warn"><b>Your subscription has ended.</b> We've stopped checking your competitors. Resubscribe to pick up where you left off.${cta}</div>`;
    }
    if (!isLive(sub, now)) {
        return `<div class="box warn"><b>Your free trial has ended.</b> We've paused checking your competitors. Subscribe to keep getting a digest every morning.${cta}</div>`;
    }
    const hours = Math.max(1, Math.ceil((trialEnd(sub).getTime() - now.getTime()) / 3_600_000));
    const left = hours > 24 ? `${Math.ceil(hours / 24)} days` : `${hours} hours`;
    return `<div class="box"><b>Free trial: ${left} left.</b> No card needed until you decide it's worth it.${cta}</div>`;
}

export async function digestPage(env: Env, token: string, origin: string, now = new Date()): Promise<Response> {
    const sub = await readSub(env, token);
    if (!sub) return html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not found</title><style>${PAGE_CSS}</style><div class="wrap"><div class="logo">Price<span>wake</span></div><p>This digest page doesn't exist or was deleted. <a href="/">Sign up again</a>.</p></div>`, 404);
    const digests = await readDigests(env, token);
    const rss = `${origin}/d/${token}/rss`;
    const items = digests.length
        ? digests.map((d, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(d.subject)}</summary><iframe sandbox="allow-popups allow-popups-to-escape-sandbox" loading="lazy" title="${esc(d.subject)}" srcdoc="${esc(`<base target="_blank">${d.html}`)}"></iframe></details>`).join('')
        : `<div class="box"><b>Your first digest is on its way.</b><p class="muted" style="margin:6px 0 0">We check stores once a day. The first check records each competitor's catalog; changes start appearing from the second day.</p></div>`;
    return html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Your competitor digest · Pricewake</title><meta name="robots" content="noindex">
<link rel="alternate" type="application/rss+xml" title="Pricewake digest" href="${esc(rss)}"><style>${PAGE_CSS}</style></head>
<body><div class="wrap"><div class="logo">Price<span>wake</span></div>
<h1 style="font-size:26px;letter-spacing:-.02em;margin:18px 0 4px">Your competitor digest</h1>
<p class="muted" style="margin:0">Watching: ${sub.competitors.map(esc).join(', ')}</p>
${planBanner(env, sub, now)}
<div class="box"><b>Bookmark this page.</b> It's private to you and updates every morning.
<p class="muted" style="margin:6px 0 0">Prefer a feed? Add <a href="${esc(rss)}">${esc(rss)}</a> to any RSS reader, or to Slack with its RSS app.</p></div>
${items}
<p class="muted" style="margin-top:32px"><button id="stop">Stop watching and delete my data</button></p>
${sub.status === 'active' ? '<p class="muted">To cancel billing, use the "Manage subscription" link in your Stripe receipt email.</p>' : ''}
<p class="muted"><a href="/">Pricewake</a> · <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a></p>
</div><script>
document.getElementById('stop').onclick=function(){if(!confirm('Delete your Pricewake digest and sign-up?'))return;
fetch('/api/unsubscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:${JSON.stringify(token)}})}).then(function(){location.reload()})};
</script></body></html>`);
}

export async function digestRss(env: Env, token: string, origin: string): Promise<Response> {
    const sub = await readSub(env, token);
    if (!sub) return new Response('Not found', { status: 404 });
    const page = `${origin}/d/${token}`;
    const cdata = (s: string) => `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
    const items = (await readDigests(env, token)).map((d) => `<item><title>${esc(d.subject)}</title><link>${esc(page)}</link>`
        + `<guid isPermaLink="false">${esc(`${token}-${d.createdAt}`)}</guid><pubDate>${new Date(d.createdAt).toUTCString()}</pubDate>`
        + `<description>${cdata(d.html)}</description></item>`).join('');
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Pricewake competitor digest</title>`
        + `<link>${esc(page)}</link><description>Daily price, stock and product changes at ${esc(sub.competitors.join(', '))}</description>${items}</channel></rss>`;
    return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'x-robots-tag': 'noindex' } });
}
