import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import {
    apiDate, byPostedDesc, fetchPage, matchesLocal, planQueries, publicUrl, RunStop, searchAll, searchUrl, toOpportunity,
    type Filters, type Query, type RawOpportunity, type SearchResponse,
} from '../src/sam.js';

const page = JSON.parse(readFileSync(new URL('./fixtures/search-page.json', import.meta.url), 'utf8')) as SearchResponse;
const raw = page.opportunitiesData!;
const KEY = 'TEST_KEY_123';

const filters = (f: Partial<Filters> = {}): Filters => ({
    keywords: [], naicsCodes: [], setAsides: [], states: [], noticeTypes: [], postedFrom: '2026-10-01', postedTo: '2026-10-07', ...f,
});

/** A PoliteClient whose fetch answers from `respond` and records each URL. */
function client(respond: (url: URL) => Response) {
    const urls: URL[] = [];
    const fetchFn = (async (u: string | URL | Request) => {
        const url = new URL(String(u));
        urls.push(url);
        return respond(url);
    }) as FetchFn;
    return { http: new PoliteClient({ userAgent: 't', delayMs: 0, maxAttempts: 1, fetchFn, sleep: async () => {} }), urls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const q: Query = { label: 'all opportunities', postedFrom: '2026-10-01', postedTo: '2026-10-07' };

describe('planQueries', () => {
    it('sends single-value filters to the API and makes one search', () => {
        const { queries, local } = planQueries(filters({ keywords: ['cyber'], naicsCodes: ['541512'], setAsides: ['SBA'], states: ['VA'], noticeTypes: ['solicitation', 'combined_synopsis_solicitation'] }));
        expect(queries).toHaveLength(1);
        expect(queries[0]).toMatchObject({ ncode: '541512', title: 'cyber', typeOfSetAside: 'SBA', state: 'VA', ptype: ['o', 'k'], label: 'NAICS 541512 + "cyber"' });
        expect(local).toEqual({});
    });

    it('fans out over NAICS codes and filters several keywords, set-asides and states locally', () => {
        const { queries, local } = planQueries(filters({ keywords: ['cyber', 'network'], naicsCodes: ['541512', '541519'], setAsides: ['SBA', '8A'], states: ['VA', 'MD'] }));
        expect(queries.map((x) => x.ncode)).toEqual(['541512', '541519']);
        expect(queries.every((x) => x.title === undefined && x.state === undefined && x.typeOfSetAside === undefined)).toBe(true);
        expect(local).toEqual({ keywords: ['cyber', 'network'], setAsides: ['SBA', '8A'], states: ['VA', 'MD'] });
    });

    it('fans out over keywords when there are no NAICS codes', () => {
        const { queries } = planQueries(filters({ keywords: ['janitorial', 'custodial'] }));
        expect(queries.map((x) => x.title)).toEqual(['janitorial', 'custodial']);
    });

    it('makes one unfiltered search when no filters are given', () => {
        expect(planQueries(filters()).queries).toEqual([{ label: 'all opportunities', postedFrom: '2026-10-01', postedTo: '2026-10-07' }]);
    });
});

describe('searchUrl', () => {
    it('uses MM/dd/yyyy dates, the max page size and comma-joined notice types', () => {
        const u = new URL(searchUrl({ ...q, ptype: ['o', 'k'], ncode: '541512', state: 'VA' }, KEY, 0));
        expect(u.origin + u.pathname).toBe('https://api.sam.gov/opportunities/v2/search');
        expect(Object.fromEntries(u.searchParams)).toEqual({
            api_key: KEY, postedFrom: '10/01/2026', postedTo: '10/07/2026', limit: '1000', offset: '0', ptype: 'o,k', ncode: '541512', state: 'VA',
        });
    });
    it('formats dates', () => expect(apiDate('2026-01-09')).toBe('01/09/2026'));
});

describe('toOpportunity', () => {
    const rows = raw.map(toOpportunity);

    it('normalizes a solicitation', () => {
        expect(rows[0]).toMatchObject({
            type: 'opportunity',
            noticeId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
            solicitationNumber: 'W91QF5-26-R-0042',
            agencyPath: 'DEPT OF DEFENSE.DEPT OF THE ARMY.AMC.ACC.ACC-APG',
            department: 'DEPT OF DEFENSE',
            noticeType: 'Solicitation',
            naicsCode: '541512',
            setAside: 'SBA',
            postedDate: '2026-10-05',
            responseDeadline: '2026-11-04T14:00:00-04:00',
            active: true,
            placeOfPerformance: { city: 'Aberdeen Proving Ground', state: 'MD', zip: '21005', country: 'USA' },
            award: null,
            samUrl: 'https://sam.gov/opp/a1b2c3d4e5f60718293a4b5c6d7e8f90/view',
            descriptionUrl: 'https://api.sam.gov/prod/opportunities/v1/noticedesc?noticeid=a1b2c3d4e5f60718293a4b5c6d7e8f90',
        });
    });

    it('never outputs point-of-contact data or the awardee', () => {
        const out = JSON.stringify(rows);
        for (const s of ['Jane Example', 'jane.example@agency.example.gov', '555-010-0100', 'John Sample', 'pointOfContact', 'Example Systems LLC', 'ABCDEF123456']) {
            expect(out).not.toContain(s);
        }
    });

    it('strips any api_key from URLs', () => {
        expect(rows[0]!.attachmentUrls).toHaveLength(1);
        expect(rows[0]!.attachmentUrls[0]).not.toContain('api_key');
        expect(publicUrl('https://x.gov/a?api_key=SECRET&b=1')).toBe('https://x.gov/a?b=1');
        expect(publicUrl('not a url')).toBeNull();
    });

    it('fills a sam.gov link when uiLink is missing and keeps award basics', () => {
        expect(rows[2]).toMatchObject({
            samUrl: 'https://sam.gov/opp/fedcba98765432100123456789abcdef/view',
            descriptionUrl: null,
            placeOfPerformance: null,
            award: { date: '2026-09-30', number: '70RCSA26C00000077', amount: 1250000 },
            attachmentUrls: [],
        });
    });

    it('sorts newest first', () => {
        expect([...rows].sort(byPostedDesc).map((r) => r.postedDate)).toEqual(['2026-10-06', '2026-10-05', '2026-10-03']);
    });
});

describe('matchesLocal', () => {
    it('matches keywords in the title, set-aside codes and place-of-performance state', () => {
        const [cyber, janitorial] = raw as [RawOpportunity, RawOpportunity];
        expect(matchesLocal(cyber, { keywords: ['CYBERSECURITY', 'nope'] })).toBe(true);
        expect(matchesLocal(janitorial, { keywords: ['cyber'] })).toBe(false);
        expect(matchesLocal(janitorial, { setAsides: ['SDVOSBC', 'SBA'] })).toBe(true);
        expect(matchesLocal(cyber, { setAsides: ['8A'] })).toBe(false);
        expect(matchesLocal(janitorial, { states: ['VA'] })).toBe(true);
        expect(matchesLocal(raw[2]!, { states: ['VA'] })).toBe(false);
    });
});

describe('fetchPage errors', () => {
    it('stops the run on a rejected key (403) without leaking it', async () => {
        const { http } = client(() => json({ error: { code: 'API_KEY_INVALID', message: 'An invalid api_key was supplied.' } }, 403));
        const err = await fetchPage(http, q, KEY, 0).catch((e) => e);
        expect(err).toBeInstanceOf(RunStop);
        expect(err.reason).toBe('invalid_api_key');
        expect(err.message).not.toContain(KEY);
    });

    it('treats an empty 404 as a bad key', async () => {
        const { http } = client(() => new Response('', { status: 404 }));
        await expect(fetchPage(http, q, KEY, 0)).rejects.toMatchObject({ reason: 'invalid_api_key' });
    });

    it('treats a JSON 404 as no results', async () => {
        const { http } = client(() => json({ error: 'No Data found' }, 404));
        await expect(fetchPage(http, q, KEY, 0)).resolves.toMatchObject({ totalRecords: 0, opportunitiesData: [] });
    });

    it('reports the daily quota (429) as a run stop', async () => {
        const { http } = client(() => json({ error: { code: 'OVER_RATE_LIMIT', message: 'You have exceeded your rate limit.' } }, 429));
        await expect(fetchPage(http, q, KEY, 0)).rejects.toMatchObject({ reason: 'quota_exceeded' });
    });

    it('reports a 400 as invalid input with the API message', async () => {
        const { http } = client(() => json({ errorMessage: 'Date range must be 1 year(s) apart' }, 400));
        await expect(fetchPage(http, q, KEY, 0)).rejects.toMatchObject({ reason: 'invalid_input', message: expect.stringContaining('1 year') });
    });
});

describe('searchAll pagination', () => {
    const make = (n: number, from = 0): RawOpportunity[] => Array.from({ length: n }, (_, i) => ({ noticeId: `n${from + i}`, title: 't' }));

    it('pages with record offsets when the API accepts them', async () => {
        const all = make(2300);
        const { http, urls } = client((u) => {
            const off = Number(u.searchParams.get('offset'));
            return json({ totalRecords: all.length, opportunitiesData: all.slice(off, off + 1000) });
        });
        const r = await searchAll(http, q, KEY);
        expect(r.items).toHaveLength(2300);
        expect(r.truncated).toBe(false);
        expect(urls.map((u) => u.searchParams.get('offset'))).toEqual(['0', '1000', '2000']);
    });

    it('switches to page indexes when a record offset comes back empty', async () => {
        const all = make(2300);
        const { http, urls } = client((u) => {
            const pageIdx = Number(u.searchParams.get('offset'));
            return json({ totalRecords: all.length, opportunitiesData: all.slice(pageIdx * 1000, pageIdx * 1000 + 1000) });
        });
        const r = await searchAll(http, q, KEY);
        expect(r.items).toHaveLength(2300);
        expect(urls.map((u) => u.searchParams.get('offset'))).toEqual(['0', '1000', '1', '2']);
    });

    it('stops at the page cap and when the caller has enough', async () => {
        const { http, urls } = client((u) => {
            const off = Number(u.searchParams.get('offset'));
            return json({ totalRecords: 100_000, opportunitiesData: make(1000, off) });
        });
        const capped = await searchAll(http, q, KEY, { maxPages: 2 });
        expect(capped).toMatchObject({ totalRecords: 100_000, truncated: true });
        expect(capped.items).toHaveLength(2000);
        urls.length = 0;
        await searchAll(http, q, KEY, { enough: (found) => found.length >= 500 });
        expect(urls).toHaveLength(1);
    });
});
