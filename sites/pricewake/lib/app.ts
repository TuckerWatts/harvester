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
}

export interface Subscriber {
    token: string;
    email: string;
    store: string | null;
    competitors: string[];
    wouldPay: 'yes' | 'maybe' | 'no' | null;
    currentTool: string | null;
    createdAt: string;
}

export interface StoredDigest {
    date: string;
    subject: string;
    html: string;
    createdAt: string;
}

export const MAX_COMPETITORS = 5;
/** Beta cap: keeps the daily run and free-tier quotas small. */
export const MAX_SUBSCRIBERS = 200;
/** Digests kept per subscriber (newest first). */
export const KEEP_DIGESTS = 30;

const subKey = (t: string) => `sub:${t}`;
const digestKey = (t: string) => `digests:${t}`;
const TOKEN_RE = /^[a-f0-9]{32}$/;

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const html = (body: string, status = 200) =>
    new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function newToken(): string {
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

async function readSub(env: Env, token: string): Promise<Subscriber | null> {
    if (!TOKEN_RE.test(token)) return null;
    const raw = await env.KV.get(subKey(token));
    return raw ? (JSON.parse(raw) as Subscriber) : null;
}

async function readDigests(env: Env, token: string): Promise<StoredDigest[]> {
    const raw = await env.KV.get(digestKey(token));
    return raw ? (JSON.parse(raw) as StoredDigest[]) : [];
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
    if (domains.length > MAX_COMPETITORS) return json({ ok: false, error: `The beta watches up to ${MAX_COMPETITORS} competitors per person.` }, 400);

    if ((await listSubKeys(env)).length >= MAX_SUBSCRIBERS) {
        return json({ ok: false, error: 'The beta is full right now. Please check back soon.' }, 503);
    }

    const wouldPay = ['yes', 'maybe', 'no'].includes(body.would_pay as string) ? (body.would_pay as Subscriber['wouldPay']) : null;
    const sub: Subscriber = {
        token: newToken(),
        email,
        store: str(body.store, 200),
        competitors: domains as string[],
        wouldPay,
        currentTool: str(body.current_tool, 500),
        createdAt: now.toISOString(),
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
    return json({ ok: true });
}

// ---------- admin API (used by the digest Actor) ----------

function authorized(request: Request, env: Env): boolean {
    const want = env.ADMIN_SECRET;
    const got = request.headers.get('authorization') ?? '';
    if (!want || want.length < 32) return false;
    const expected = `Bearer ${want}`;
    if (got.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i);
    return diff === 0;
}

export async function adminSubscribers(request: Request, env: Env): Promise<Response> {
    if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
    const subs: Subscriber[] = [];
    for (const name of await listSubKeys(env)) {
        const raw = await env.KV.get(name);
        if (raw) subs.push(JSON.parse(raw) as Subscriber);
    }
    return json(subs.map(({ token, competitors }) => ({ token, competitors })));
}

/** Aggregate sign-up numbers for the go/no-go decision. No emails. */
export async function adminStats(request: Request, env: Env): Promise<Response> {
    if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401);
    const counts = { subscribers: 0, wouldPay: { yes: 0, maybe: 0, no: 0, unanswered: 0 } };
    for (const name of await listSubKeys(env)) {
        const raw = await env.KV.get(name);
        if (!raw) continue;
        const s = JSON.parse(raw) as Subscriber;
        counts.subscribers++;
        counts.wouldPay[s.wouldPay ?? 'unanswered']++;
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

// ---------- subscriber pages ----------

const PAGE_CSS = `:root{--bg:#fbfaf7;--card:#fff;--ink:#16181d;--muted:#5d6370;--line:#e6e3dc;--accent:#0f7a55;--accent-ink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--card:#1b1e23;--ink:#eceae5;--muted:#a3a8b2;--line:#2c3037;--accent:#3fbf8c;--accent-ink:#08130e}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,sans-serif}
.wrap{max-width:760px;margin:0 auto;padding:24px 16px 64px}a{color:var(--accent)}
.logo{font-weight:700;font-size:19px;letter-spacing:-.02em}.logo span{color:var(--accent)}
.muted{color:var(--muted);font-size:14px}.box{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:16px 0}
details{background:var(--card);border:1px solid var(--line);border-radius:12px;margin:12px 0}summary{cursor:pointer;padding:14px 18px;font-weight:600}
iframe{width:100%;height:640px;border:0;border-top:1px solid var(--line);background:#fff;border-radius:0 0 12px 12px}
button{font:inherit;background:none;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 12px;cursor:pointer}`;

export async function digestPage(env: Env, token: string, origin: string): Promise<Response> {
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
<div class="box"><b>Bookmark this page.</b> It's private to you and updates every morning.
<p class="muted" style="margin:6px 0 0">Prefer a feed? Add <a href="${esc(rss)}">${esc(rss)}</a> to any RSS reader, or to Slack with its RSS app.</p></div>
${items}
<p class="muted" style="margin-top:32px"><button id="stop">Stop watching and delete my data</button></p>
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
