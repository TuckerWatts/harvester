// Hacker News search via the public HN Search API (Algolia): https://hn.algolia.com/api
// No key; limited to 10,000 requests/hour per IP. We make one request per keyword per item kind.

import type { PoliteClient } from './lib/http.js';

const API = 'https://hn.algolia.com/api/v1/search_by_date';
/** The API returns at most this many hits for one query. */
export const MAX_HITS = 1000;

export type Kind = 'story' | 'comment';

export interface Hit {
    objectID: string;
    created_at: string;
    created_at_i: number;
    title?: string | null;
    url?: string | null;
    story_text?: string | null;
    points?: number | null;
    num_comments?: number | null;
    comment_text?: string | null;
    story_id?: number | null;
    story_title?: string | null;
    story_url?: string | null;
    parent_id?: number | null;
}

interface SearchResponse {
    hits: Hit[];
    nbHits: number;
}

/** One story or comment that mentions a keyword. Author usernames are deliberately left out. */
export interface Mention {
    type: 'mention';
    keyword: string;
    kind: Kind;
    id: string;
    hnUrl: string;
    title: string | null;
    url: string | null;
    text: string | null;
    points: number | null;
    numComments: number | null;
    storyId: string | null;
    parentId: string | null;
    createdAt: string;
}

export interface SearchParams {
    keyword: string;
    kind: Kind;
    sinceEpoch: number;
    minPoints?: number;
}

export function searchUrl({ keyword, kind, sinceEpoch, minPoints }: SearchParams): string {
    const filters = [`created_at_i>${sinceEpoch}`];
    if (kind === 'story' && minPoints) filters.push(`points>=${minPoints}`);
    const qs = new URLSearchParams({
        // Quoted for exact-phrase matching; typo tolerance off so "postgres" doesn't match "posters".
        query: `"${keyword.replace(/"/g, '')}"`,
        tags: kind,
        numericFilters: filters.join(','),
        hitsPerPage: String(MAX_HITS),
        typoTolerance: 'false',
    });
    return `${API}?${qs}`;
}

export async function search(http: PoliteClient, params: SearchParams): Promise<{ mentions: Mention[]; truncated: boolean }> {
    const res = await http.getJson<SearchResponse>(searchUrl(params));
    return {
        mentions: res.hits.map((h) => toMention(h, params.keyword, params.kind)),
        truncated: res.nbHits > res.hits.length,
    };
}

export function toMention(h: Hit, keyword: string, kind: Kind): Mention {
    const isStory = kind === 'story';
    return {
        type: 'mention',
        keyword,
        kind,
        id: h.objectID,
        hnUrl: `https://news.ycombinator.com/item?id=${h.objectID}`,
        title: (isStory ? h.title : h.story_title) ?? null,
        url: (isStory ? h.url : h.story_url) || null,
        text: htmlToText(isStory ? h.story_text : h.comment_text),
        points: isStory ? (h.points ?? null) : null,
        numComments: isStory ? (h.num_comments ?? null) : null,
        storyId: isStory ? h.objectID : h.story_id != null ? String(h.story_id) : null,
        parentId: !isStory && h.parent_id != null ? String(h.parent_id) : null,
        createdAt: h.created_at,
    };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** HN's comment HTML (<p>, <a>, <i>, <pre><code>, entities) to plain text. */
export function htmlToText(html: string | null | undefined): string | null {
    if (!html) return null;
    const text = html
        .replace(/<p>/gi, '\n\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<a\s[^>]*href="([^"]*)"[^>]*>.*?<\/a>/gi, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
        .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
        .trim();
    return text || null;
}
