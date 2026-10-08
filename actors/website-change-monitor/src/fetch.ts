// Fetches one public page politely: robots.txt first, then a plain GET. Login walls, bot challenges and
// HTTP failures become TargetErrors (free error rows). It never tries to get around a block.

import { TargetError, type BaseReason } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';

export type Reason = BaseReason | 'http_error' | 'unsupported_content' | 'too_large' | 'selector_not_found';

export interface Page {
    finalUrl: string;
    contentType: string;
    body: string;
}

export const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,*/*;q=0.5';

/** Bot-protection interstitials. Seeing one means we stop; we never solve or bypass it. */
const CHALLENGE_MARKERS: RegExp[] = [
    /<title>\s*just a moment\.\.\.\s*<\/title>/i,
    /<title>\s*attention required!\s*\|\s*cloudflare\s*<\/title>/i,
    /cf-browser-verification|challenge-platform\/h\/|cf_chl_opt/i,
    /<title>\s*access denied\s*<\/title>/i,
    /<title>\s*pardon our interruption\s*<\/title>/i,
    /px-captcha|_incapsula_resource|captcha-delivery\.com|geo\.captcha-delivery/i,
    /<title>\s*(robot|bot) check\s*<\/title>|are you a robot\?/i,
];

export function looksLikeChallenge(html: string): boolean {
    const head = html.slice(0, 50_000);
    return CHALLENGE_MARKERS.some((re) => re.test(head));
}

export function isTextual(contentType: string): boolean {
    const ct = contentType.toLowerCase();
    return ct === '' || ct.startsWith('text/') || ct.includes('html') || ct.includes('xml') || ct.includes('json');
}

export async function fetchPage(http: PoliteClient, url: string): Promise<Page> {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new TargetError<Reason>('invalid_input', `"${url}" is not a valid URL. Use a full address like https://example.com/pricing.`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new TargetError<Reason>('invalid_input', `"${url}" is not an http(s) URL.`);
    }
    if (!(await http.robotsAllow(url))) throw new TargetError<Reason>('robots_disallowed', `robots.txt on ${parsed.origin} disallows ${parsed.pathname}; skipping.`);
    const res = await http.get(url, ACCEPT);
    const origin = parsed.origin;
    if (res.status === 401 || res.status === 403) {
        await res.body?.cancel();
        throw new TargetError<Reason>('blocked', `${origin} refused access (HTTP ${res.status}). The page may need a login or block automated visitors; this Actor does not bypass that.`);
    }
    if (res.status === 404 || res.status === 410) {
        await res.body?.cancel();
        throw new TargetError<Reason>('not_found', `Page not found (HTTP ${res.status}): ${url}`);
    }
    if (!res.ok) {
        await res.body?.cancel();
        throw new TargetError<Reason>('http_error', `${url} returned HTTP ${res.status}.`);
    }
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]!.trim();
    if (!isTextual(contentType)) {
        await res.body?.cancel();
        throw new TargetError<Reason>('unsupported_content', `${url} is ${contentType}, not a web page. Only HTML and text pages are supported.`);
    }
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) {
        await res.body?.cancel();
        throw new TargetError<Reason>('too_large', `${url} is ${Math.round(declared / 1e6)} MB; the limit is ${MAX_BYTES / 1024 / 1024} MB.`);
    }
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new TargetError<Reason>('too_large', `${url} is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
    if (contentType.includes('html') && looksLikeChallenge(body)) {
        throw new TargetError<Reason>('blocked', `${origin} answered with a bot-check page instead of content. This Actor does not solve or bypass bot checks.`);
    }
    return { finalUrl: res.url || url, contentType, body };
}
