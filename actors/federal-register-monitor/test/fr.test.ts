import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TargetError } from '../src/lib/errors.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import {
    ALL_TYPES, cfrRef, FederalRegister, freshDocuments, mergeResults, parseKeyword, plainText, resolveAgencies, searchUrl, sinceDate, toDocument,
    type AgencyInfo, type Found, type Query, type RawDocument, type SearchResponse,
} from '../src/fr.js';

// Real response: GET /api/v1/documents/2026-20447,2026-20321,2026-20503,2026-20468.json with the Actor's fields[]
// (recorded 2026-10-07; long abstracts/dates and topics trimmed).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/documents.json', import.meta.url), 'utf8')) as SearchResponse;
const raw = (n: string) => fixture.results!.find((d) => d.document_number === n)!;
// Real entries from GET /api/v1/agencies.json, trimmed to a few agencies and fields.
const agencyList = JSON.parse(readFileSync(new URL('./fixtures/agencies.json', import.meta.url), 'utf8')) as AgencyInfo[];

const q = (over: Partial<Query> = {}): Query => ({ term: null, agencies: [], types: ALL_TYPES, since: '2026-09-30', significantOnly: false, ...over });

describe('searchUrl', () => {
    it('builds term, agency, type, date and significance conditions', () => {
        const u = new URL(searchUrl(q({ term: '"artificial intelligence"', agencies: ['environmental-protection-agency', 'food-and-drug-administration'], types: ['RULE', 'PRORULE'], significantOnly: true }), 2, 500));
        const p = u.searchParams;
        expect(u.origin + u.pathname).toBe('https://www.federalregister.gov/api/v1/documents.json');
        expect(p.get('conditions[term]')).toBe('"artificial intelligence"');
        expect(p.getAll('conditions[agencies][]')).toEqual(['environmental-protection-agency', 'food-and-drug-administration']);
        expect(p.getAll('conditions[type][]')).toEqual(['RULE', 'PRORULE']);
        expect(p.get('conditions[publication_date][gte]')).toBe('2026-09-30');
        expect(p.get('conditions[significant]')).toBe('1');
        expect(p.get('order')).toBe('newest');
        expect(p.get('per_page')).toBe('500');
        expect(p.get('page')).toBe('2');
        expect(p.getAll('fields[]')).toContain('regulation_id_numbers');
    });

    it('omits filters that are not set, and the type filter when all types are selected', () => {
        const p = new URL(searchUrl(q())).searchParams;
        expect(p.has('conditions[term]')).toBe(false);
        expect(p.has('conditions[agencies][]')).toBe(false);
        expect(p.has('conditions[type][]')).toBe(false);
        expect(p.has('conditions[significant]')).toBe(false);
        expect(p.get('per_page')).toBe('1000');
        expect(p.get('page')).toBe('1');
    });
});

describe('input parsing', () => {
    it('computes the look-back start date and caps it at 365 days', () => {
        const now = new Date('2026-10-07T15:00:00Z');
        expect(sinceDate(7, now)).toBe('2026-09-30');
        expect(sinceDate(0, now)).toBe('2026-10-06');
        expect(sinceDate(1000, now)).toBe('2025-10-07');
    });

    it('normalizes keywords and rejects ones that are too short', () => {
        expect(parseKeyword('  artificial   intelligence ')).toBe('artificial intelligence');
        expect(() => parseKeyword('"a"')).toThrow(TargetError);
        expect(parseKeyword('AI')).toBe('AI');
    });
});

describe('resolveAgencies', () => {
    it('accepts slugs, full names and short names', () => {
        const { resolved, unknown } = resolveAgencies(['environmental-protection-agency', 'Food and Drug Administration', 'SEC', 'irs'], agencyList);
        expect([...resolved.values()]).toEqual(['environmental-protection-agency', 'food-and-drug-administration', 'securities-and-exchange-commission', 'internal-revenue-service']);
        expect(unknown).toEqual([]);
    });

    it('reports unknown agencies with suggestions', () => {
        const { resolved, unknown } = resolveAgencies(['environmental protection', 'department of nothing'], agencyList);
        expect(resolved.size).toBe(0);
        expect(unknown[0]).toEqual({ input: 'environmental protection', suggestions: ['environmental-protection-agency'] });
        expect(unknown[1]!.suggestions).toEqual([]);
    });
});

describe('toDocument', () => {
    it('normalizes a significant multi-agency final rule', () => {
        const d = toDocument(raw('2026-20447'), ['transparency']);
        expect(d).toMatchObject({
            type: 'document',
            documentNumber: '2026-20447',
            title: 'Transparency in Coverage',
            documentType: 'Rule',
            significant: true,
            regulationIdNumbers: ['0938-AV64', '1210-AC30', '1545-BR51'],
            effectiveOn: '2026-12-07',
            commentsCloseOn: null,
            matchedKeywords: ['transparency'],
            htmlUrl: expect.stringMatching(/^https:\/\/www\.federalregister\.gov\/documents\/2026\/\d\d\/\d\d\/2026-20447\//),
            pdfUrl: expect.stringMatching(/^https:\/\/www\.govinfo\.gov\/.*2026-20447\.pdf$/),
        });
        expect(d.agencies).toContainEqual({ name: 'Internal Revenue Service', slug: 'internal-revenue-service' });
        expect(d.agencies.length).toBeGreaterThanOrEqual(3);
        expect(d.cfrReferences).toContain('26 CFR 54');
        expect(d.cfrReferences).toContain('29 CFR 2590');
        expect(d.action).toBeTruthy();
        expect(d.abstract).toBeTruthy();
    });

    it('normalizes an executive order', () => {
        const d = toDocument(raw('2026-20321'));
        expect(d).toMatchObject({
            documentType: 'Presidential Document',
            subtype: 'Executive Order',
            executiveOrderNumber: '14434',
            signingDate: '2026-09-29',
            abstract: null,
            significant: null,
            agencies: [{ name: 'Executive Office of the President', slug: 'executive-office-of-the-president' }],
            matchedKeywords: [],
        });
    });

    it('keeps comment deadlines and dockets on a proposed rule, and strips inline tags', () => {
        const d = toDocument(raw('2026-20468'));
        expect(d.documentType).toBe('Proposed Rule');
        expect(d.commentsCloseOn).toBe('2026-11-05');
        expect(d.docketIds).toContain('EPA-HQ-OAR-2024-0078');
        expect(d.regulationIdNumbers).toEqual(['2060-AW33']);
        expect(d.significant).toBe(false);
        expect(d.cfrReferences).toEqual(['40 CFR 81']);
        expect(d.abstract).toContain('PM2.5');
        expect(d.abstract).not.toMatch(/<INF>/);
        expect(d.commentUrl).toMatch(/regulations\.gov/);
    });

    it('handles a notice without dates or CFR references', () => {
        const d = toDocument(raw('2026-20503'));
        expect(d.documentType).toBe('Notice');
        expect(d.cfrReferences).toEqual([]);
        expect(d.agencies.map((a) => a.slug)).toContain('food-and-drug-administration');
    });

    it('tolerates agencies without a slug and odd CFR references', () => {
        const d = toDocument({ ...raw('2026-20503'), agencies: [{ raw_name: 'SOME BOARD' }], cfr_references: [{ title: 12, part: null, chapter: 'II' }, { title: null }] });
        expect(d.agencies).toEqual([{ name: 'SOME BOARD', slug: null }]);
        expect(d.cfrReferences).toEqual(['12 CFR Chapter II']);
        expect(cfrRef({ title: 40 })).toBe('40 CFR');
        expect(plainText('  ')).toBeNull();
    });
});

describe('merge and onlyNew', () => {
    const docs = fixture.results!;

    it('merges keyword results once per document and lists every keyword', () => {
        const found: Found = new Map();
        mergeResults(found, [raw('2026-20447'), raw('2026-20468')], 'coverage');
        mergeResults(found, [raw('2026-20468')], 'air quality');
        mergeResults(found, [raw('2026-20468')], 'air quality');
        expect(found.size).toBe(2);
        expect(found.get('2026-20468')!.matched).toEqual(['coverage', 'air quality']);
    });

    it('returns everything newest first on a first run, and skips delivered documents after', () => {
        const found = mergeResults(new Map(), docs, null);
        const first = freshDocuments(found, {});
        expect(first).toHaveLength(4);
        for (let i = 1; i < first.length; i++) expect(first[i - 1]!.publicationDate >= first[i]!.publicationDate).toBe(true);
        const seen = { '2026-20447': '2026-10-05T00:00:00.000Z', '2026-20321': '2026-10-02T00:00:00.000Z' };
        expect(freshDocuments(found, seen).map((d) => d.documentNumber).sort()).toEqual(['2026-20468', '2026-20503']);
    });
});

// ---- Client behavior with a fake fetch ----

type Reply = { status?: number; body?: unknown; headers?: Record<string, string>; url?: string };

function frWith(replies: (url: URL, n: number) => Reply, perPage = 2) {
    const urls: URL[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        urls.push(url);
        const r = replies(url, urls.length);
        const res = new Response(r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body), {
            status: r.status ?? 200,
            headers: { 'content-type': 'application/json; charset=utf-8', ...r.headers },
        });
        if (r.url) Object.defineProperty(res, 'url', { value: r.url });
        return res;
    }) as FetchFn;
    const http = new PoliteClient({ userAgent: 'test', delayMs: 0, fetchFn, sleep: async () => {} });
    return { fr: new FederalRegister(http, perPage), urls };
}

const pageOf = (docs: RawDocument[], count: number): SearchResponse => ({ count, results: docs });

async function reasonOf(p: Promise<unknown>): Promise<string> {
    try {
        await p;
    } catch (err) {
        if (err instanceof TargetError) return err.reason;
        throw err;
    }
    throw new Error('expected a TargetError');
}

describe('FederalRegister client', () => {
    const d = fixture.results!;

    it('pages until the last short page', async () => {
        const { fr, urls } = frWith((u) => {
            const page = Number(u.searchParams.get('page'));
            return { body: pageOf(page === 1 ? d.slice(0, 2) : d.slice(2, 3), 3) };
        });
        const r = await fr.search(q());
        expect(urls.map((u) => u.searchParams.get('page'))).toEqual(['1', '2']);
        expect(r.docs).toHaveLength(3);
        expect(r.truncated).toBe(false);
    });

    it('stops at the 10,000-result cap and flags truncation', async () => {
        const big = frWith(() => ({ body: pageOf(Array.from({ length: 2_000 }, () => d[0]!), 10_000) }), 2_000);
        const r = await big.fr.search(q());
        expect(big.urls.map((u) => u.searchParams.get('page'))).toEqual(['1', '2', '3', '4', '5']);
        expect(r.truncated).toBe(true);
    });

    it('returns an empty result without extra requests', async () => {
        const { fr, urls } = frWith(() => ({ body: { count: 0, description: 'none' } }));
        const r = await fr.search(q());
        expect(r.docs).toEqual([]);
        expect(urls).toHaveLength(1);
    });

    it('maps a 400 with field errors to invalid_input with the API message', async () => {
        const { fr } = frWith(() => ({ status: 400, body: { errors: { agencies: 'invalid value' } } }));
        const p = fr.search(q({ agencies: ['nope'] }));
        await expect(p).rejects.toThrow(/agencies: invalid value/);
    });

    it('maps the pagination-limit 400 to invalid_input', async () => {
        const { fr } = frWith(() => ({ status: 400, body: { status: 400, message: 'Pagination limit exceeded.' } }));
        expect(await reasonOf(fr.search(q()))).toBe('invalid_input');
    });

    it('reports the CAPTCHA redirect as blocked and does not retry it', async () => {
        const { fr, urls } = frWith(() => ({ body: '<html>Request Access</html>', headers: { 'content-type': 'text/html' }, url: 'https://unblock.federalregister.gov/' }));
        expect(await reasonOf(fr.search(q()))).toBe('blocked');
        expect(urls).toHaveLength(1);
    });

    it('maps a persistent 503 to unavailable', async () => {
        const { fr } = frWith(() => ({ status: 503 }));
        expect(await reasonOf(fr.search(q()))).toBe('unavailable');
    });
});
