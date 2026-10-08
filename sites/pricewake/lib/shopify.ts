// Pricewake as an embedded Shopify app. A shop is an ordinary Subscriber with `shop` set, so the
// daily digest Actor treats it like any web sign-up. Shopify handles install (managed install),
// billing (managed pricing, including the free trial) and the admin frame; this file verifies
// Shopify's session tokens and webhooks, keeps billing status in sync, and serves the admin page.

import {
    esc, html, isLive, json, MAX_COMPETITORS, MAX_SUBSCRIBERS, newToken, normalizeDomain, PRICE_LABEL,
    readAllSubs, readDigests, readSub, subKey, digestKey, writeSub, type Env, type Subscriber,
} from './app';

const shopKey = (shop: string) => `shop:${shop}`;
const tokenKey = (shop: string) => `shop-token:${shop}`;
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const API_VERSION = '2026-10';
/** Clock skew allowed on session-token exp/nbf. */
const SKEW_SEC = 10;

const enc = new TextEncoder();

function b64urlDecode(s: string): Uint8Array {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
    return diff === 0;
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

/**
 * Verifies an App Bridge session token (HS256 JWT signed with the app secret) and returns the
 * shop domain it was issued for, or null if it's forged, expired, or for another app.
 */
export async function verifySessionToken(token: string, apiKey: string, secret: string, now = new Date()): Promise<string | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, sig] = parts as [string, string, string];
    try {
        const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h))) as { alg?: string };
        if (header.alg !== 'HS256') return null;
        if (!sameBytes(b64urlDecode(sig), await hmac(secret, `${h}.${p}`))) return null;
        const c = JSON.parse(new TextDecoder().decode(b64urlDecode(p))) as Record<string, unknown>;
        const t = now.getTime() / 1000;
        if (c.aud !== apiKey) return null;
        if (typeof c.exp !== 'number' || t > c.exp + SKEW_SEC) return null;
        if (typeof c.nbf === 'number' && t < c.nbf - SKEW_SEC) return null;
        const dest = new URL(String(c.dest)).hostname;
        const iss = new URL(String(c.iss)).hostname;
        return dest === iss && SHOP_RE.test(dest) ? dest : null;
    } catch {
        return null;
    }
}

/** Verifies X-Shopify-Hmac-Sha256: base64 HMAC-SHA256 of the raw body with the app secret. */
export async function verifyWebhook(body: string, header: string, secret: string): Promise<boolean> {
    try {
        return sameBytes(Uint8Array.from(atob(header), (c) => c.charCodeAt(0)), await hmac(secret, body));
    } catch {
        return false;
    }
}

/** Shopify's hosted plan picker for managed pricing. */
export function planUrl(env: Env, shop: string): string {
    return `https://admin.shopify.com/store/${shop.replace(/\.myshopify\.com$/, '')}/charges/${env.SHOPIFY_APP_HANDLE ?? 'pricewake'}/pricing_plans`;
}

async function shopSub(env: Env, shop: string): Promise<Subscriber | null> {
    const token = await env.KV.get(shopKey(shop));
    return token ? readSub(env, token) : null;
}

async function deleteShop(env: Env, shop: string): Promise<void> {
    const token = await env.KV.get(shopKey(shop));
    if (token) {
        await env.KV.delete(subKey(token));
        await env.KV.delete(digestKey(token));
    }
    await env.KV.delete(shopKey(shop));
    await env.KV.delete(tokenKey(shop));
}

export interface ShopifyDeps {
    /** The shop's GraphQL ID (gid://shopify/Shop/N), via an offline Admin API token. Null if unreachable. */
    shopGid(env: Env, shop: string, sessionToken: string): Promise<string | null>;
    /** Whether the shop has an active plan (Partner API). Null if Shopify can't be reached. */
    hasActivePlan(env: Env, shopGid: string): Promise<boolean | null>;
}

/** Exchanges the session token for an offline access token (cached in KV) and reads the shop's ID. */
async function shopGidLive(env: Env, shop: string, sessionToken: string): Promise<string | null> {
    const query = async (access: string) => fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-shopify-access-token': access },
        body: JSON.stringify({ query: '{ shop { id } }' }),
    });
    const exchange = async (): Promise<string | null> => {
        const res = await fetch(`https://${shop}/admin/oauth/access_token`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
                client_id: env.SHOPIFY_API_KEY,
                client_secret: env.SHOPIFY_API_SECRET,
                grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
                subject_token: sessionToken,
                subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
                requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
            }),
        });
        if (!res.ok) return null;
        const access = ((await res.json()) as { access_token?: string }).access_token ?? null;
        if (access) await env.KV.put(tokenKey(shop), access);
        return access;
    };
    try {
        let access = (await env.KV.get(tokenKey(shop))) ?? (await exchange());
        if (!access) return null;
        let res = await query(access);
        if (res.status === 401) {
            access = await exchange();
            if (!access) return null;
            res = await query(access);
        }
        if (!res.ok) return null;
        const id = ((await res.json()) as { data?: { shop?: { id?: string } } }).data?.shop?.id;
        return id && id.startsWith('gid://shopify/Shop/') ? id : null;
    } catch {
        return null;
    }
}

/** Shopify App Pricing has no subscription webhooks; the Partner API is the source of truth. */
async function hasActivePlanLive(env: Env, shopGid: string): Promise<boolean | null> {
    if (!env.SHOPIFY_PARTNER_ORG_ID || !env.SHOPIFY_PARTNER_TOKEN || !env.SHOPIFY_APP_ID) return null;
    try {
        const res = await fetch(`https://partners.shopify.com/${env.SHOPIFY_PARTNER_ORG_ID}/api/${API_VERSION}/graphql.json`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-shopify-access-token': env.SHOPIFY_PARTNER_TOKEN },
            body: JSON.stringify({
                query: 'query($appId: ID!, $shopId: ID!) { activeSubscription(appId: $appId, shopId: $shopId) { billingPeriod } }',
                variables: { appId: `gid://shopify/App/${env.SHOPIFY_APP_ID}`, shopId: shopGid },
            }),
        });
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: { activeSubscription?: unknown }; errors?: unknown };
        if (body.errors || !body.data) return null;
        return body.data.activeSubscription != null;
    } catch {
        return null;
    }
}

const liveDeps: ShopifyDeps = { shopGid: shopGidLive, hasActivePlan: hasActivePlanLive };
/** How long a plan check is trusted. Page loads re-check sooner when no plan is active. */
const PLAN_TTL_MS = 20 * 3_600_000;
/** Partner API checks per digest run: stays under Workers' subrequest cap; the rest wait a day. */
export const MAX_PLAN_REFRESH = 40;

async function applyPlan(env: Env, sub: Subscriber, active: boolean | null, now: Date): Promise<void> {
    if (active === null) return; // keep the last known status
    sub.status = active ? 'active' : sub.status === 'active' ? 'canceled' : sub.status;
    sub.planCheckedAt = now.toISOString();
    await writeSub(env, sub);
}

/**
 * Re-checks plans of installed shops before the daily digest run, so a merchant who cancels
 * without opening the app stops being checked. Oldest checks first, capped per run.
 */
export async function refreshShopPlans(env: Env, now = new Date(), deps: ShopifyDeps = liveDeps): Promise<number> {
    const due = (await readAllSubs(env))
        .filter((s) => s.shop && s.shopGid && s.status === 'active' && now.getTime() - new Date(s.planCheckedAt ?? 0).getTime() > PLAN_TTL_MS)
        .sort((a, b) => (a.planCheckedAt ?? '').localeCompare(b.planCheckedAt ?? ''))
        .slice(0, MAX_PLAN_REFRESH);
    for (const sub of due) await applyPlan(env, sub, await deps.hasActivePlan(env, sub.shopGid!), now);
    return due.length;
}

async function authShop(request: Request, env: Env, now: Date): Promise<string | null> {
    if (!env.SHOPIFY_API_KEY || !env.SHOPIFY_API_SECRET) return null;
    const m = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '');
    return m ? verifySessionToken(m[1]!, env.SHOPIFY_API_KEY, env.SHOPIFY_API_SECRET, now) : null;
}

/** Finds or creates the shop's subscriber record (first call after install). */
async function ensureShopSub(env: Env, shop: string, now: Date): Promise<Subscriber> {
    const existing = await shopSub(env, shop);
    if (existing) return existing;
    const sub: Subscriber = { token: newToken(), email: '', store: shop, competitors: [], currentTool: null, createdAt: now.toISOString(), shop };
    await writeSub(env, sub);
    await env.KV.put(shopKey(shop), sub.token);
    return sub;
}

/** GET /shopify/api/state: everything the admin page shows. */
export async function shopifyState(request: Request, env: Env, now = new Date(), deps: ShopifyDeps = liveDeps): Promise<Response> {
    const shop = await authShop(request, env, now);
    if (!shop) return json({ error: 'unauthorized' }, 401);
    const sub = await ensureShopSub(env, shop, now);
    // Re-check the plan on every load until one is active (the merchant may have just come back
    // from the plan page), then at most once per PLAN_TTL_MS.
    const stale = now.getTime() - new Date(sub.planCheckedAt ?? 0).getTime() > PLAN_TTL_MS;
    if (sub.status !== 'active' || stale) {
        if (!sub.shopGid) {
            const session = (request.headers.get('authorization') ?? '').slice('Bearer '.length);
            const gid = await deps.shopGid(env, shop, session);
            if (gid) {
                sub.shopGid = gid;
                await writeSub(env, sub);
            }
        }
        if (sub.shopGid) await applyPlan(env, sub, await deps.hasActivePlan(env, sub.shopGid), now);
    }
    const digests = (await readDigests(env, sub.token)).slice(0, 14);
    return json({
        shop,
        competitors: sub.competitors,
        maxCompetitors: MAX_COMPETITORS,
        plan: isLive(sub, now) ? 'active' : sub.status === 'canceled' ? 'canceled' : 'none',
        planUrl: planUrl(env, shop),
        priceLabel: PRICE_LABEL,
        digests: digests.map(({ date, subject, html: body }) => ({ date, subject, html: body })),
    });
}

/** POST /shopify/api/competitors {competitors: "a.com\nb.com"} */
export async function shopifySaveCompetitors(request: Request, env: Env, now = new Date()): Promise<Response> {
    const shop = await authShop(request, env, now);
    if (!shop) return json({ error: 'unauthorized' }, 401);
    const body = (await request.json().catch(() => ({}))) as { competitors?: unknown };
    const raw = typeof body.competitors === 'string' ? body.competitors.split(/[\s,]+/).filter((s) => s.trim()) : [];
    const domains = [...new Set(raw.map(normalizeDomain))];
    if (domains.includes(null)) return json({ ok: false, error: 'One of those doesn\'t look like a store address (example: rivalbrand.com).' }, 400);
    if (domains.length > MAX_COMPETITORS) return json({ ok: false, error: `You can watch up to ${MAX_COMPETITORS} competitor stores.` }, 400);
    if ((domains as string[]).includes(shop)) {
        return json({ ok: false, error: 'That\'s your own store. Add your competitors\' stores instead.' }, 400);
    }
    const sub = await ensureShopSub(env, shop, now);
    const wasEmpty = !sub.competitors.length;
    if (wasEmpty && domains.length && isLive(sub, now)) {
        const live = (await readAllSubs(env)).filter((s) => isLive(s, now) && s.competitors.length).length;
        if (live >= MAX_SUBSCRIBERS) return json({ ok: false, error: 'We\'re at capacity right now. Please try again in a few days.' }, 503);
    }
    sub.competitors = domains as string[];
    await writeSub(env, sub);
    return json({ ok: true, competitors: sub.competitors });
}

/**
 * POST /shopify/webhooks: app/uninstalled and the mandatory privacy topics. (Shopify App Pricing
 * sends no subscription webhooks; plans are checked through the Partner API instead.) Pricewake stores no customer data, so customer requests have nothing to return or erase.
 */
export async function shopifyWebhook(request: Request, env: Env): Promise<Response> {
    if (!env.SHOPIFY_API_SECRET) return json({ error: 'not configured' }, 503);
    const body = await request.text();
    if (!(await verifyWebhook(body, request.headers.get('x-shopify-hmac-sha256') ?? '', env.SHOPIFY_API_SECRET))) {
        return json({ error: 'bad signature' }, 401);
    }
    const topic = request.headers.get('x-shopify-topic') ?? '';
    const shop = (request.headers.get('x-shopify-shop-domain') ?? '').toLowerCase();
    if (!SHOP_RE.test(shop)) return json({ received: true, ignored: 'no shop' });

    if (topic === 'app/uninstalled' || topic === 'shop/redact') {
        await deleteShop(env, shop);
    }
    // customers/data_request and customers/redact: no customer data is stored.
    return json({ received: true });
}

/** GET /shopify: the embedded admin page. Data loads from /shopify/api/state with a session token. */
export function shopifyAppPage(request: Request, env: Env): Response {
    const shop = (new URL(request.url).searchParams.get('shop') ?? '').toLowerCase();
    const frameAncestors = SHOP_RE.test(shop) ? `https://${shop} https://admin.shopify.com` : 'https://admin.shopify.com';
    const page = APP_PAGE.replace('__API_KEY__', esc(env.SHOPIFY_API_KEY ?? ''));
    const res = html(page);
    res.headers.set('content-security-policy', `frame-ancestors ${frameAncestors};`);
    return res;
}

const APP_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="shopify-api-key" content="__API_KEY__">
<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>
<title>Pricewake</title>
<style>
:root{--bg:#f1f1f1;--card:#fff;--ink:#303030;--muted:#616161;--line:#e3e3e3;--accent:#0f7a55;--accent-ink:#fff;--crit:#8e1f0b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 -apple-system,BlinkMacSystemFont,"San Francisco","Segoe UI",Roboto,sans-serif}
.wrap{max-width:900px;margin:0 auto;padding:20px 16px 48px}
.card{background:var(--card);border-radius:12px;box-shadow:0 1px 0 rgba(26,26,26,.07),0 0 0 1px rgba(26,26,26,.06);padding:16px 18px;margin:0 0 16px}
h2{font-size:15px;margin:0 0 6px}.muted{color:var(--muted)}p{margin:6px 0}
textarea{width:100%;min-height:110px;font:inherit;border:1px solid #8a8a8a;border-radius:8px;padding:8px 10px;resize:vertical}
.btn{display:inline-block;background:#303030;color:#fff;border:0;border-radius:8px;padding:7px 14px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.btn.primary{background:var(--accent);color:var(--accent-ink)}.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:10px}
.banner{border-left:4px solid var(--accent)}.banner.warn{border-left-color:var(--crit)}
.err{color:var(--crit)}details{background:var(--card);border-radius:12px;box-shadow:0 0 0 1px rgba(26,26,26,.06);margin:0 0 10px}
summary{cursor:pointer;padding:12px 16px;font-weight:600}iframe{width:100%;height:560px;border:0;border-top:1px solid var(--line);border-radius:0 0 12px 12px;background:#fff}
</style></head><body><div class="wrap" id="app"><div class="card"><p class="muted">Loading…</p></div></div>
<script>
var app=document.getElementById('app');
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function load(){fetch('/shopify/api/state').then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()}).then(render).catch(function(e){
app.innerHTML='<div class="card"><p class="err">Couldn\\'t load Pricewake ('+esc(e.message)+'). Reload the page; if it keeps happening, email support.</p></div>'})}
function render(s){
var plan='';
if(s.plan!=='active'){plan='<div class="card banner'+(s.plan==='canceled'?' warn':'')+'"><h2>'+(s.plan==='canceled'?'Your plan has ended':'Start your free trial')+'</h2>'
+'<p>'+(s.plan==='canceled'?'We\\'ve paused checking your competitors. Pick a plan to pick up where you left off.':'Choose the plan to start watching. 3 days free, then '+esc(s.priceLabel)+'. Cancel any time from your Shopify admin.')+'</p>'
+'<div class="row"><button class="btn primary" id="plan">Choose plan</button></div></div>'}
var digests=s.digests.length?s.digests.map(function(d,i){return'<details'+(i===0?' open':'')+'><summary>'+esc(d.subject)+'</summary><iframe sandbox="allow-popups allow-popups-to-escape-sandbox" title="'+esc(d.subject)+'" srcdoc="'+esc('<base target="_blank">'+d.html)+'"></iframe></details>'}).join('')
:'<div class="card"><h2>Your first digest is on its way</h2><p class="muted">'+(s.competitors.length?'We check each competitor once a day. The first check records their catalog; price drops, restocks and new products show up here from the second day.':'Add a competitor store above to get started.')+'</p></div>';
app.innerHTML=plan+'<div class="card"><h2>Competitor stores</h2><p class="muted">Up to '+s.maxCompetitors+' Shopify stores, one per line (for example: rivalbrand.com). We read their public catalog once a day: prices, compare-at prices, stock and new or removed products.</p>'
+'<textarea id="comp" placeholder="rivalbrand.com">'+esc(s.competitors.join('\\n'))+'</textarea><div class="row"><button class="btn" id="save">Save</button><span id="msg" class="muted"></span></div></div>'
+'<h2 style="margin:20px 2px 10px">Daily digests</h2>'+digests;
var pb=document.getElementById('plan');if(pb)pb.onclick=function(){window.open(s.planUrl,'_top')};
document.getElementById('save').onclick=function(){var m=document.getElementById('msg');m.className='muted';m.textContent='Saving…';
fetch('/shopify/api/competitors',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({competitors:document.getElementById('comp').value})})
.then(function(r){return r.json()}).then(function(b){if(b.ok){m.textContent='Saved. Changes appear in tomorrow\\'s digest.';shopify.toast.show('Competitors saved')}else{m.className='err';m.textContent=b.error}})
.catch(function(){m.className='err';m.textContent='Couldn\\'t save. Try again.'})}}
load();
</script></body></html>`;
