import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { htmlToText, search, searchUrl, toMention, type Hit } from '../src/hn.js';
import { PoliteClient, type FetchFn } from '../src/lib/http.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as { hits: Hit[]; nbHits: number };
const stories = fixture('search-story.json');
const comments = fixture('search-comment.json');

describe('searchUrl', () => {
    it('quotes the phrase, turns off typo tolerance, and combines numeric filters', () => {
        const u = new URL(searchUrl({ keyword: 'open "source"', kind: 'story', sinceEpoch: 1000, minPoints: 50 }));
        expect(u.searchParams.get('query')).toBe('"open source"');
        expect(u.searchParams.get('tags')).toBe('story');
        expect(u.searchParams.get('typoTolerance')).toBe('false');
        expect(u.searchParams.get('numericFilters')).toBe('created_at_i>1000,points>=50');
    });

    it('ignores minPoints for comments', () => {
        const u = new URL(searchUrl({ keyword: 'x', kind: 'comment', sinceEpoch: 1, minPoints: 50 }));
        expect(u.searchParams.get('numericFilters')).toBe('created_at_i>1');
    });
});

describe('toMention', () => {
    it('normalizes a story', () => {
        const m = toMention(stories.hits[0]!, 'postgres', 'story');
        expect(m).toMatchObject({ type: 'mention', keyword: 'postgres', kind: 'story', parentId: null });
        expect(m.hnUrl).toBe(`https://news.ycombinator.com/item?id=${m.id}`);
        expect(m.storyId).toBe(m.id);
        expect(m.title).toBeTruthy();
        expect(typeof m.points).toBe('number');
    });

    it('normalizes a comment with its story context and plain-text body', () => {
        const m = toMention(comments.hits[0]!, 'postgres', 'comment');
        expect(m).toMatchObject({ kind: 'comment', points: null, numComments: null });
        expect(m.storyId).toMatch(/^\d+$/);
        expect(m.parentId).toMatch(/^\d+$/);
        expect(m.text).toBeTruthy();
        expect(m.text).not.toMatch(/<[a-z]+[ >]|&#x/i);
    });

    it('never includes the author', () => {
        const withAuthor = { ...comments.hits[0]!, author: 'someone' } as Hit;
        expect(JSON.stringify(toMention(withAuthor, 'x', 'comment'))).not.toContain('someone');
    });
});

describe('htmlToText', () => {
    it('converts paragraphs, links, tags and entities', () => {
        const html = 'I&#x27;d use <i>Postgres</i>.<p>See <a href="https:&#x2F;&#x2F;example.com&#x2F;x" rel="nofollow">https:&#x2F;&#x2F;example.com&#x2F;x</a> &amp; <code>psql</code>';
        expect(htmlToText(html)).toBe("I'd use Postgres.\n\nSee https://example.com/x & psql");
    });
    it('returns null for empty input', () => {
        expect(htmlToText(null)).toBeNull();
        expect(htmlToText('')).toBeNull();
    });
});

describe('search', () => {
    it('reports truncation when there are more hits than returned', async () => {
        const body = { hits: stories.hits, nbHits: 5000 };
        const fetchFn = (async () => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })) as FetchFn;
        const r = await search(new PoliteClient({ userAgent: 't', delayMs: 0, fetchFn }), { keyword: 'x', kind: 'story', sinceEpoch: 0 });
        expect(r.truncated).toBe(true);
        expect(r.mentions).toHaveLength(stories.hits.length);
    });
});
