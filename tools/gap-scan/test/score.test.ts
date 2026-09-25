import { describe, expect, it } from 'vitest';
import { scoreNiche, type ActorRow } from '../src/score.js';
import { assessFit } from '../src/guardrails.js';

let n = 0;
function actor(users30d: number, over: Partial<ActorRow> = {}): ActorRow {
    n++;
    return {
        id: `id${n}`,
        slug: `dev${n}/actor`,
        title: 'Example Scraper',
        url: `https://apify.com/dev${n}/actor`,
        niche: 'example / general',
        platform: 'example',
        dataType: 'general',
        categories: [],
        users30d,
        usersTotal: users30d * 10,
        runs30d: users30d * 20,
        failRate: 0.02,
        rating: null,
        reviews: 0,
        pricingModel: 'PPE',
        price: '$1/1k result',
        lastRunAt: null,
        text: 'Example Scraper',
        ...over,
    };
}

describe('crowding', () => {
    it('ranks the same demand lower when it is split among more active competitors', () => {
        const few = scoreNiche('few', [actor(300), actor(300)]);
        const many = scoreNiche('many', Array.from({ length: 30 }, () => actor(20)));
        expect(few.users30d).toBe(many.users30d);
        expect(few.competitors).toBe(2);
        expect(many.competitors).toBe(30);
        expect(many.usersPerEntrant).toBeCloseTo(600 / 31);
        expect(many.score).toBeLessThan(few.score);
    });

    it('does not count clones below the active threshold as competitors', () => {
        const niche = scoreNiche('clones', [actor(500), ...Array.from({ length: 20 }, () => actor(0))]);
        expect(niche.competitors).toBe(1);
    });
});

describe('strong leader', () => {
    it('treats a dominant free leader as hard to displace', () => {
        const paid = scoreNiche('paid', [actor(900), actor(100)]);
        const free = scoreNiche('free', [actor(900, { pricingModel: 'FREE' }), actor(100)]);
        expect(free.weakness).toBeCloseTo(paid.weakness / 2);
    });
});

describe('guardrails', () => {
    it('flags every Google product for a terms review', () => {
        expect(assessFit('google flights', 'general', []).verdict).toBe('flag');
        expect(assessFit('sec', 'general', []).verdict).toBe('ok');
    });
});
