// SAM.gov contract opportunities via the official Get Opportunities Public API (v2):
// https://open.gsa.gov/api/get-opportunities-public-api/
// Needs the user's own SAM.gov public API key. Personal keys get about 10 requests a day
// (1,000 with a SAM.gov role), so every request counts: one search per query, 1,000 records per page.

import { TargetError, type BaseReason } from './lib/errors.js';
import type { PoliteClient } from './lib/http.js';

export const API = 'https://api.sam.gov/opportunities/v2/search';
/** The API's maximum page size. */
export const PAGE_SIZE = 1000;
/** Hard stop per query so one broad search can't burn a whole day's key quota. */
export const MAX_PAGES_PER_QUERY = 5;

export type Reason = BaseReason | 'invalid_api_key' | 'quota_exceeded';

/** Notice types: input value -> the API's `ptype` code. */
export const NOTICE_TYPES = {
    solicitation: 'o',
    combined_synopsis_solicitation: 'k',
    presolicitation: 'p',
    sources_sought: 'r',
    special_notice: 's',
    award_notice: 'a',
    justification: 'u',
    sale_of_surplus_property: 'g',
    intent_to_bundle: 'i',
} as const;
export type NoticeType = keyof typeof NOTICE_TYPES;

export const SET_ASIDES = [
    'SBA', 'SBP', '8A', '8AN', 'HZC', 'HZS', 'SDVOSBC', 'SDVOSBS', 'WOSB', 'WOSBSS', 'EDWOSB', 'EDWOSBSS', 'LAS', 'IEE', 'ISBEE', 'BICiv', 'VSA', 'VSS',
] as const;

/** Raised for problems that stop the whole run (bad key, daily quota), not just one query. */
export class RunStop extends TargetError<Reason> {}

interface CodeName {
    code?: string | null;
    name?: string | null;
}

/** The fields we read from one `opportunitiesData` item. Point-of-contact data is never read. */
export interface RawOpportunity {
    noticeId: string;
    title?: string | null;
    solicitationNumber?: string | null;
    fullParentPathName?: string | null;
    fullParentPathCode?: string | null;
    postedDate?: string | null;
    type?: string | null;
    baseType?: string | null;
    archiveType?: string | null;
    archiveDate?: string | null;
    typeOfSetAside?: string | null;
    typeOfSetAsideDescription?: string | null;
    responseDeadLine?: string | null;
    naicsCode?: string | null;
    classificationCode?: string | null;
    active?: string | null;
    award?: { date?: string | null; number?: string | null; amount?: number | string | null } | null;
    description?: string | null;
    placeOfPerformance?: { city?: CodeName | null; state?: CodeName | null; country?: CodeName | null; zip?: string | null } | null;
    additionalInfoLink?: string | null;
    uiLink?: string | null;
    resourceLinks?: string[] | null;
}

export interface SearchResponse {
    totalRecords: number;
    limit?: number;
    offset?: number;
    opportunitiesData?: RawOpportunity[];
}

/** One opportunity row. No point-of-contact names, emails or phone numbers, and no awardee. */
export interface Opportunity {
    type: 'opportunity';
    noticeId: string;
    title: string | null;
    solicitationNumber: string | null;
    agencyPath: string | null;
    department: string | null;
    noticeType: string | null;
    baseNoticeType: string | null;
    naicsCode: string | null;
    classificationCode: string | null;
    setAside: string | null;
    setAsideDescription: string | null;
    postedDate: string | null;
    responseDeadline: string | null;
    archiveDate: string | null;
    active: boolean | null;
    placeOfPerformance: { city: string | null; state: string | null; zip: string | null; country: string | null } | null;
    award: { date: string | null; number: string | null; amount: number | null } | null;
    samUrl: string;
    descriptionUrl: string | null;
    additionalInfoUrl: string | null;
    attachmentUrls: string[];
}

/** One API search: server-side filters only. */
export interface Query {
    /** Human-readable label, used as the error-row target. */
    label: string;
    postedFrom: string; // YYYY-MM-DD
    postedTo: string; // YYYY-MM-DD
    ncode?: string;
    title?: string;
    typeOfSetAside?: string;
    state?: string;
    ptype?: string[];
}

/** Filters applied after the API call, for multi-value inputs the API takes only one of. */
export interface LocalFilter {
    keywords?: string[];
    setAsides?: string[];
    states?: string[];
}

export interface Filters {
    keywords: string[];
    naicsCodes: string[];
    setAsides: string[];
    states: string[];
    noticeTypes: NoticeType[];
    postedFrom: string;
    postedTo: string;
}

/**
 * Plans as few API searches as possible. A filter with one value goes to the API. Several NAICS codes
 * (or, without NAICS codes, several keywords) become one search each; any other multi-value filter is
 * applied locally to the results.
 */
export function planQueries(f: Filters): { queries: Query[]; local: LocalFilter } {
    const base: Query = { label: '', postedFrom: f.postedFrom, postedTo: f.postedTo };
    if (f.noticeTypes.length) base.ptype = f.noticeTypes.map((t) => NOTICE_TYPES[t]);
    if (f.setAsides.length === 1) base.typeOfSetAside = f.setAsides[0];
    if (f.states.length === 1) base.state = f.states[0];
    const local: LocalFilter = {};
    if (f.setAsides.length > 1) local.setAsides = f.setAsides;
    if (f.states.length > 1) local.states = f.states;

    let queries: Query[];
    if (f.naicsCodes.length > 0) {
        if (f.keywords.length === 1) base.title = f.keywords[0];
        if (f.keywords.length > 1) local.keywords = f.keywords;
        queries = f.naicsCodes.map((n) => ({ ...base, ncode: n }));
    } else if (f.keywords.length > 0) {
        queries = f.keywords.map((k) => ({ ...base, title: k }));
    } else {
        queries = [{ ...base }];
    }
    for (const q of queries) q.label = labelOf(q);
    return { queries, local };
}

function labelOf(q: Query): string {
    const parts: string[] = [];
    if (q.ncode) parts.push(`NAICS ${q.ncode}`);
    if (q.title) parts.push(`"${q.title}"`);
    return parts.length ? parts.join(' + ') : 'all opportunities';
}

/** MM/dd/yyyy, the only date format the API accepts. */
export function apiDate(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-');
    return `${m}/${d}/${y}`;
}

export function searchUrl(q: Query, apiKey: string, offset: number): string {
    const qs = new URLSearchParams({
        api_key: apiKey,
        postedFrom: apiDate(q.postedFrom),
        postedTo: apiDate(q.postedTo),
        limit: String(PAGE_SIZE),
        offset: String(offset),
    });
    if (q.ptype?.length) qs.set('ptype', q.ptype.join(','));
    if (q.ncode) qs.set('ncode', q.ncode);
    if (q.title) qs.set('title', q.title);
    if (q.typeOfSetAside) qs.set('typeOfSetAside', q.typeOfSetAside);
    if (q.state) qs.set('state', q.state);
    return `${API}?${qs}`;
}

/** Reads one page and maps every failure to a clear reason. Never puts the API key in a message. */
export async function fetchPage(http: PoliteClient, q: Query, apiKey: string, offset: number): Promise<SearchResponse> {
    let res: Response;
    try {
        res = await http.get(searchUrl(q, apiKey, offset));
    } catch (err) {
        if (err instanceof TargetError && err.reason === 'rate_limited') throw quotaError();
        throw err;
    }
    const body = await res.text();
    const msg = res.ok ? undefined : errorMessage(body);
    if (res.status === 429 || /OVER_RATE_LIMIT|rate limit|quota/i.test(msg ?? '')) throw quotaError();
    if (res.status === 401 || res.status === 403 || /api[_ ]?key/i.test(msg ?? '')) {
        throw new RunStop('invalid_api_key', `SAM.gov rejected the API key (HTTP ${res.status}${msg ? `: ${msg}` : ''}). Check the "SAM.gov API key" input: use the public API key from your SAM.gov Account Details page. Keys expire every 90 days.`);
    }
    if (res.status === 404) {
        // The API answers 404 both for "no matching data" (JSON body) and, with an empty body, for a key it doesn't accept.
        if (!body.trim()) {
            throw new RunStop('invalid_api_key', 'SAM.gov returned HTTP 404 with an empty body, which it does when the API key is missing, invalid or not yet active. Check the "SAM.gov API key" input (from your SAM.gov Account Details page).');
        }
        return { totalRecords: 0, opportunitiesData: [] };
    }
    if (res.status === 400) throw new TargetError<Reason>('invalid_input', `SAM.gov refused the search${msg ? `: ${msg}` : ''}.`);
    if (!res.ok) throw new TargetError<Reason>('network_error', `SAM.gov returned HTTP ${res.status}${msg ? `: ${msg}` : ''}.`);
    try {
        const json = JSON.parse(body) as SearchResponse;
        return { ...json, totalRecords: Number(json.totalRecords) || 0, opportunitiesData: json.opportunitiesData ?? [] };
    } catch {
        throw new TargetError<Reason>('network_error', 'SAM.gov did not return valid JSON.');
    }
}

function quotaError(): RunStop {
    return new RunStop('quota_exceeded', 'Your SAM.gov API key has used up its daily request limit (about 10 a day for a personal key without a SAM.gov role, 1,000 with one). Results found so far were kept; the rest will be returned on the next run after the limit resets.');
}

/** Pulls a short error text out of SAM.gov / api.data.gov error bodies. */
export function errorMessage(body: string): string | undefined {
    try {
        const j = JSON.parse(body) as Record<string, unknown>;
        const e = j.error as Record<string, unknown> | string | undefined;
        const text = (typeof e === 'object' && e ? (e.message ?? e.code) : e) ?? j.errorMessage ?? j.message ?? j.detail ?? j.title;
        return typeof text === 'string' && text ? text.slice(0, 300) : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Every opportunity for one query, following pagination. The docs call `offset` a page index, but
 * clients commonly treat it as a record offset; we try the record offset first and switch to page
 * indexes if that comes back empty, so either behavior works for one extra request at most.
 */
export async function searchAll(
    http: PoliteClient,
    q: Query,
    apiKey: string,
    opts: { maxPages?: number; enough?: (found: RawOpportunity[]) => boolean } = {},
): Promise<{ items: RawOpportunity[]; totalRecords: number; truncated: boolean }> {
    const maxPages = opts.maxPages ?? MAX_PAGES_PER_QUERY;
    const byId = new Map<string, RawOpportunity>();
    const first = await fetchPage(http, q, apiKey, 0);
    for (const o of first.opportunitiesData ?? []) if (o?.noticeId) byId.set(o.noticeId, o);
    const total = first.totalRecords;
    let pages = 1;
    let pageIndexMode = false;
    let page = 1;
    while (byId.size < total && pages < maxPages && !(opts.enough?.([...byId.values()]) ?? false)) {
        const offset = pageIndexMode ? page : page * PAGE_SIZE;
        const r = await fetchPage(http, q, apiKey, offset);
        pages++;
        const data = r.opportunitiesData ?? [];
        if (data.length === 0) {
            if (pageIndexMode || page !== 1) break;
            pageIndexMode = true; // record offset gave nothing: the API wants page indexes
            continue;
        }
        const before = byId.size;
        for (const o of data) if (o?.noticeId) byId.set(o.noticeId, o);
        if (byId.size === before) break; // no progress: stop rather than loop
        page++;
    }
    return { items: [...byId.values()], totalRecords: total, truncated: byId.size < total };
}

export function matchesLocal(o: RawOpportunity, f: LocalFilter): boolean {
    if (f.keywords?.length) {
        const title = (o.title ?? '').toLowerCase();
        if (!f.keywords.some((k) => title.includes(k.toLowerCase()))) return false;
    }
    if (f.setAsides?.length) {
        const sa = (o.typeOfSetAside ?? '').toUpperCase();
        if (!f.setAsides.some((s) => s.toUpperCase() === sa)) return false;
    }
    if (f.states?.length) {
        const st = (o.placeOfPerformance?.state?.code ?? '').toUpperCase();
        if (!f.states.includes(st)) return false;
    }
    return true;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function toOpportunity(o: RawOpportunity): Opportunity {
    const pop = o.placeOfPerformance;
    const place = pop
        ? { city: str(pop.city?.name), state: str(pop.state?.code), zip: str(pop.zip), country: str(pop.country?.code) }
        : null;
    const amount = o.award?.amount == null || o.award.amount === '' ? null : Number(o.award.amount);
    const award = o.award && (o.award.date || o.award.number || amount != null)
        ? { date: str(o.award.date), number: str(o.award.number), amount: Number.isFinite(amount) ? amount : null }
        : null;
    const agencyPath = str(o.fullParentPathName);
    return {
        type: 'opportunity',
        noticeId: o.noticeId,
        title: str(o.title),
        solicitationNumber: str(o.solicitationNumber),
        agencyPath,
        department: agencyPath ? agencyPath.split('.')[0]!.trim() : null,
        noticeType: str(o.type),
        baseNoticeType: str(o.baseType),
        naicsCode: str(o.naicsCode),
        classificationCode: str(o.classificationCode),
        setAside: str(o.typeOfSetAside),
        setAsideDescription: str(o.typeOfSetAsideDescription),
        postedDate: str(o.postedDate),
        responseDeadline: str(o.responseDeadLine),
        archiveDate: str(o.archiveDate),
        active: o.active == null ? null : /^y/i.test(o.active),
        placeOfPerformance: place && Object.values(place).some((v) => v) ? place : null,
        award,
        samUrl: str(o.uiLink) ?? `https://sam.gov/opp/${encodeURIComponent(o.noticeId)}/view`,
        descriptionUrl: publicUrl(o.description),
        additionalInfoUrl: publicUrl(o.additionalInfoLink),
        attachmentUrls: (o.resourceLinks ?? []).map(publicUrl).filter((u): u is string => !!u),
    };
}

/** Keeps only http(s) URLs and strips any api_key, so a key can never leak into the dataset. */
export function publicUrl(v: unknown): string | null {
    const s = str(v);
    if (!s || !/^https?:\/\//i.test(s)) return null;
    try {
        const u = new URL(s);
        u.searchParams.delete('api_key');
        return u.toString();
    } catch {
        return null;
    }
}

/** Newest first; ties broken by notice ID for stable output. */
export function byPostedDesc(a: Opportunity, b: Opportunity): number {
    return (b.postedDate ?? '').localeCompare(a.postedDate ?? '') || a.noticeId.localeCompare(b.noticeId);
}
