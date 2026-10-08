import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TargetError } from '../src/lib/errors.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';
import { markSeen, unseen } from '../src/lib/seen.js';
import {
    cpscUrl, FDA_PAGE_SIZE, fdaDate, fdaUrl, fromCpsc, fromFda, matchKeywords, parseKeywords, recallKey, RecallsClient, sortRecalls, windowFor,
    type FdaResponse, type RawCpsc, type RawFda,
} from '../src/recalls.js';

// Real responses recorded 2026-10-07, trimmed:
//   CPSC: /RestWebServices/Recall?format=json&RecallDateStart=2026-09-20&RecallDateEnd=2026-10-07 (3 of 23 records)
//   openFDA: /{food,drug,device}/enforcement.json?search=report_date:[20260901 TO 20261007]&limit=2&sort=report_date:desc
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;
const cpsc = load<RawCpsc[]>('cpsc-recalls.json');
const food = load<FdaResponse>('fda-food.json');
const drug = load<FdaResponse>('fda-drug.json');
const device = load<FdaResponse>('fda-device.json');
const cpscById = (n: string) => cpsc.find((r) => r.RecallNumber === n)!;

describe('date windows and URLs', () => {
    const now = new Date('2026-10-07T15:30:00Z');

    it('builds a whole-day UTC window and caps it at 365 days', () => {
        const w = windowFor(30, now);
        expect(w.start.toISOString()).toBe('2026-09-07T00:00:00.000Z');
        expect(w.end.toISOString()).toBe('2026-10-07T00:00:00.000Z');
        expect(windowFor(9999, now).start.toISOString()).toBe('2025-10-07T00:00:00.000Z');
        expect(windowFor(0, now).start.toISOString()).toBe('2026-10-06T00:00:00.000Z');
    });

    it('builds the CPSC URL with RecallDateStart/End', () => {
        expect(cpscUrl(windowFor(30, now))).toBe('https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallDateStart=2026-09-07&RecallDateEnd=2026-10-07');
    });

    it('builds openFDA URLs with a report_date range, newest first, paged', () => {
        const u = fdaUrl('fda-device', windowFor(30, now), 1000);
        expect(u).toBe('https://api.fda.gov/device/enforcement.json?search=report_date:[20260907+TO+20261007]&sort=report_date:desc&limit=1000&skip=1000');
        expect(fdaUrl('fda-food', windowFor(7, now))).toContain('/food/enforcement.json?search=report_date:[20260930+TO+20261007]');
    });

    it('converts FDA compact dates', () => {
        expect(fdaDate('20260930')).toBe('2026-09-30');
        expect(fdaDate('')).toBeNull();
        expect(fdaDate(undefined)).toBeNull();
    });
});

describe('fromCpsc', () => {
    it('normalizes a CPSC recall and drops consumer contact details', () => {
        const r = fromCpsc(cpscById('27011'));
        expect(r).toMatchObject({
            type: 'recall',
            source: 'cpsc',
            agency: 'CPSC',
            recallId: '27011',
            date: '2026-10-01',
            title: 'Kobayashi Recalls Rechargeable Hand Warmers Due to Risk of Serious Injury from Fire and Burn Hazards',
            productTypes: ['Electric Blankets/Warmers'],
            firms: ['Kobayashi Consumer Products, LLC, of Dalton, Georgia'],
            classification: null,
            remedyOptions: ['Refund'],
            manufacturedIn: ['China'],
            relatedNotices: ['https://recalls-rappels.canada.ca/en/alert-recall/hothands-rechargeable-hand-warmers-recalled-due-burn-hazard'],
        });
        expect(r.url).toMatch(/^https:\/\/www\.cpsc\.gov\/Recalls\/2027\/Kobayashi/);
        expect(r.hazard).toMatch(/lithium-ion battery/);
        expect(r.quantity).toMatch(/^About 77,000/);
        expect(r.distribution).toMatch(/^Bass Pro Shops/);
        expect(r.remedy).toMatch(/full refund/);
        expect(JSON.stringify(r)).not.toContain('555-010-0199'); // from ConsumerContact
        expect(JSON.stringify(r)).not.toContain('sedgwick.com');
        expect(r).not.toHaveProperty('ConsumerContact');
    });

    it('collects manufacturers and importers, countries and images', () => {
        const r = fromCpsc(cpscById('27014'));
        expect(r.firms).toEqual(['Zhongshan Lebo Medical Co., Ltd., of China', 'Shenzhen Yunshangqinyang E-commerce Ltd., dba Agrish Direct, of China']);
        expect(r.manufacturedIn).toEqual(['China']);
        expect(r.distribution).toMatch(/^Amazon\.com/);
        expect(r.injuries).toMatch(/one report/);
        const abc = fromCpsc(cpscById('27003'));
        expect(abc.images.length).toBe(5);
        expect(abc.images[0]).toMatch(/^https:\/\/www\.cpsc\.gov\//);
    });
});

describe('fromFda', () => {
    it('normalizes a food recall', () => {
        const r = fromFda('fda-food', food.results![0] as RawFda);
        expect(r).toMatchObject({
            source: 'fda-food',
            agency: 'FDA',
            recallId: 'H-1395-2026',
            date: '2026-09-30',
            title: 'Class I food recall by WFM Purchasing, LP: Undeclared Egg Allergen',
            firms: ['WFM Purchasing, LP'],
            hazard: 'Undeclared Egg Allergen',
            classification: 'Class I',
            status: 'Ongoing',
            distribution: 'CA, AZ, NJ, MA, RI, CT, NY',
            quantity: '21 Wheels',
            firmLocation: 'Austin, TX, United States',
            recallInitiationDate: '2026-09-08',
            remedy: null,
            brands: [],
            url: 'https://api.fda.gov/food/enforcement.json?search=recall_number:%22H-1395-2026%22',
        });
        expect(r).not.toHaveProperty('address_1');
        expect(JSON.stringify(r)).not.toContain('550 Bowie');
    });

    it('reads openfda brand names and NDCs on drug recalls', () => {
        const r = fromFda('fda-drug', drug.results![0] as RawFda);
        expect(r.recallId).toBe('D-0860-2026');
        expect(r.brands).toEqual(['GENTLE EYES LUBRICANT EYE DROPS']);
        expect(r.ndcs).toEqual(['17312-430']);
        expect(r.classification).toBe('Class II');
        expect(r.title).toMatch(/^Class II drug recall by Sterling Pharmaceutical Services LLC: Lack of Assurance of Sterility$/);
    });

    it('normalizes a device recall', () => {
        const r = fromFda('fda-device', device.results![0] as RawFda);
        expect(r.recallId).toBe('Z-3247-2026');
        expect(r.title).toMatch(/medical device recall by Olympus/);
        expect(r.codeInfo).toMatch(/CD-B622LA/);
        expect(r.url).toContain('/device/enforcement.json');
    });
});

describe('keywords', () => {
    const kobayashi = fromCpsc(cpscById('27011'));
    const olympus = fromFda('fda-device', device.results![0] as RawFda);

    it('cleans, dedupes case-insensitively and drops 1-char keywords', () => {
        expect(parseKeywords([' Hand  Warmer ', 'hand warmer', 'x', '', 'Listeria'])).toEqual(['hand warmer', 'Listeria']);
    });

    it('matches any keyword, case-insensitively, across title, firm, brand and hazard', () => {
        expect(matchKeywords(kobayashi, [])).toEqual([]);
        expect(matchKeywords(kobayashi, ['LITHIUM-ION', 'Listeria'])).toEqual(['LITHIUM-ION']);
        expect(matchKeywords(kobayashi, ['dalton, georgia'])).toEqual(['dalton, georgia']); // firm
        expect(matchKeywords(olympus, ['cd-b622la'])).toEqual(['cd-b622la']); // code info / product
        expect(matchKeywords(fromFda('fda-drug', drug.results![0] as RawFda), ['gentle eyes'])).toEqual(['gentle eyes']);
        expect(matchKeywords(kobayashi, ['Listeria'])).toBeNull();
    });
});

describe('ordering and onlyNew memory', () => {
    const all = sortRecalls([
        ...cpsc.map(fromCpsc),
        ...food.results!.map((r) => fromFda('fda-food', r)),
        ...device.results!.map((r) => fromFda('fda-device', r)),
    ]);

    it('sorts newest first', () => {
        const dates = all.map((r) => r.date);
        expect(dates).toEqual([...dates].sort().reverse());
        expect(all[0]!.source).toBe('cpsc'); // 2026-10-01 vs FDA 2026-09-30
    });

    it('keys recalls by source so equal numbers from different agencies stay distinct', () => {
        expect(recallKey({ source: 'cpsc', recallId: '27011' })).toBe('cpsc:27011');
        expect(recallKey({ source: 'fda-food', recallId: '27011' })).not.toBe(recallKey({ source: 'cpsc', recallId: '27011' }));
    });

    it('delivers only unseen recalls on the next run', () => {
        const first = all.slice(0, 3);
        const seen = markSeen({}, first, recallKey, (r) => r.date, 395, new Date('2026-10-07T00:00:00Z'));
        const next = unseen(all, seen, recallKey);
        expect(next).toHaveLength(all.length - 3);
        expect(next.some((r) => first.includes(r))).toBe(false);
    });
});

// ---- Client behavior with a fake fetch ----

type Reply = { status?: number; body?: unknown };

function clientWith(replies: (url: URL, n: number) => Reply, hasApiKey = false) {
    const urls: URL[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
        const url = new URL(String(input));
        urls.push(url);
        const r = replies(url, urls.length);
        return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200 });
    }) as FetchFn;
    const sleep = async () => {};
    const http = new PoliteClient({ userAgent: 'test', delayMs: 0, maxAttempts: 2, fetchFn, sleep });
    return { client: new RecallsClient(http, http, { hasApiKey }), urls };
}

async function reasonOf(p: Promise<unknown>): Promise<string> {
    try {
        await p;
    } catch (err) {
        if (err instanceof TargetError) return err.reason;
        throw err;
    }
    throw new Error('expected a TargetError');
}

const win = windowFor(30, new Date('2026-10-07T00:00:00Z'));
const fdaPage = (n: number, total: number): FdaResponse => ({ meta: { results: { skip: 0, limit: FDA_PAGE_SIZE, total } }, results: Array.from({ length: n }, () => food.results![0]!) });

describe('RecallsClient', () => {
    it('reads CPSC', async () => {
        const { client } = clientWith(() => ({ body: cpsc }));
        expect(await client.cpsc(win)).toHaveLength(3);
    });

    it('maps a CPSC outage to unavailable', async () => {
        const { client } = clientWith(() => ({ status: 503 }));
        expect(await reasonOf(client.cpsc(win))).toBe('unavailable');
        const html = clientWith(() => ({ body: { not: 'a list' } }));
        expect(await reasonOf(html.client.cpsc(win))).toBe('unavailable');
    });

    it('pages openFDA until total is reached', async () => {
        const { client, urls } = clientWith((u) => (u.searchParams.get('skip') === '0' ? { body: fdaPage(FDA_PAGE_SIZE, 1500) } : { body: fdaPage(500, 1500) }));
        const r = await client.fda('fda-food', win);
        expect(r.records).toHaveLength(1500);
        expect(r.truncated).toBe(false);
        expect(urls.map((u) => u.searchParams.get('skip'))).toEqual(['0', '1000']);
    });

    it('treats openFDA NOT_FOUND as no recalls', async () => {
        const { client } = clientWith(() => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'No matches found!' } } }));
        expect((await client.fda('fda-drug', win)).records).toEqual([]);
    });

    it('stops FDA sources after a 429 with a quota message', async () => {
        const { client, urls } = clientWith(() => ({ status: 429, body: { error: { code: 'OVER_RATE_LIMIT', message: 'API rate limit exceeded' } } }));
        expect(await reasonOf(client.fda('fda-food', win))).toBe('rate_limited');
        expect(client.fdaStopped?.message).toMatch(/1,000 requests per day/);
        const before = urls.length;
        expect(await reasonOf(client.fda('fda-device', win))).toBe('rate_limited');
        expect(urls.length).toBe(before);
    });

    it('reports a rejected API key', async () => {
        const { client } = clientWith(() => ({ status: 403, body: { error: { code: 'API_KEY_INVALID', message: 'An invalid api_key was supplied.' } } }), true);
        expect(await reasonOf(client.fda('fda-food', win))).toBe('invalid_api_key');
    });
});
