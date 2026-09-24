// Thin client for the public Apify Store API. No token required.
// Docs: https://docs.apify.com/api/v2/store-get

const API = 'https://api.apify.com/v2';
const USER_AGENT = 'harvester-gap-scan/0.1 (+store analysis; contact via Apify profile)';
const PAGE_SIZE = 1000;
const DELAY_MS = 1000;

export interface RunStats30d {
    SUCCEEDED?: number;
    FAILED?: number;
    ABORTED?: number;
    'TIMED-OUT'?: number;
    TOTAL?: number;
}

export interface StoreItem {
    id: string;
    name: string;
    username: string;
    title: string;
    description?: string;
    categories?: string[];
    url?: string;
    notice?: string;
    stats: {
        totalUsers?: number;
        totalUsers7Days?: number;
        totalUsers30Days?: number;
        totalUsers90Days?: number;
        totalRuns?: number;
        lastRunStartedAt?: string;
        actorReviewCount?: number;
        actorReviewRating?: number;
        publicActorRunStats30Days?: RunStats30d;
    };
    currentPricingInfo?: {
        pricingModel?: string;
        pricePerUnitUsd?: number;
        pricingPerEvent?: {
            actorChargeEvents?: Record<string, {
                eventTitle?: string;
                isPrimaryEvent?: boolean;
                eventPriceUsd?: number;
                eventTieredPricingUsd?: Record<string, { tieredEventPriceUsd: number }>;
            }>;
        };
    };
}

export interface ActorDetail {
    modifiedAt?: string;
    isDeprecated?: boolean;
    taggedBuilds?: Record<string, { finishedAt?: string }>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string, attempt = 1): Promise<T> {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (res.status === 429 || res.status >= 500) {
        if (attempt >= 5) throw new Error(`GET ${url} failed after ${attempt} attempts: ${res.status}`);
        const retryAfter = Number(res.headers.get('retry-after')) || 2 ** attempt;
        await sleep(retryAfter * 1000);
        return getJson<T>(url, attempt + 1);
    }
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
    return (await res.json()) as T;
}

const CATEGORIES = [
    'AUTOMATION', 'LEAD_GENERATION', 'DEVELOPER_TOOLS', 'SOCIAL_MEDIA', 'ECOMMERCE', 'OTHER', 'AI', 'JOBS',
    'REAL_ESTATE', 'BUSINESS', 'INTEGRATIONS', 'SEO_TOOLS', 'VIDEOS', 'AGENTS', 'NEWS', 'TRAVEL', 'MCP_SERVERS',
    'MARKETING', 'OPEN_SOURCE', 'SPORTS', 'FOR_CREATORS', 'EDUCATION', 'GAMES',
];

/** Page through one Store listing. Empty pages are retried because the API is served by replicas that disagree. */
async function fetchListing(params: Record<string, string>, maxItems: number, log: (m: string) => void) {
    const items: StoreItem[] = [];
    let offset = 0;
    let total = Infinity;
    let emptyStreak = 0;
    while (offset < Math.min(total, maxItems)) {
        const qs = new URLSearchParams({ ...params, limit: String(PAGE_SIZE), offset: String(offset) });
        const { data } = await getJson<{ data: { total: number; items: StoreItem[] } }>(`${API}/store?${qs}`);
        await sleep(DELAY_MS);
        total = data.total;
        if (data.items.length === 0) {
            if (++emptyStreak >= 3) break;
            continue;
        }
        emptyStreak = 0;
        items.push(...data.items);
        offset += data.items.length;
    }
    log(`store ${JSON.stringify(params)}: ${items.length} rows (total ${total})`);
    return items;
}

/**
 * Store ordering is not stable between requests, so a single pass misses rows.
 * Union a full popularity pass with per-category popularity passes; demand is concentrated
 * in the top few thousand Actors, so the per-category passes cover what matters.
 */
export async function fetchStoreCatalog(log: (m: string) => void = console.error): Promise<StoreItem[]> {
    const byId = new Map<string, StoreItem>();
    const add = (rows: StoreItem[]) => rows.forEach((r) => byId.set(r.id, r));
    add(await fetchListing({ sortBy: 'popularity' }, Infinity, log));
    for (const category of CATEGORIES) {
        add(await fetchListing({ sortBy: 'popularity', category }, 5000, log));
    }
    log(`store: ${byId.size} unique Actors`);
    return [...byId.values()];
}

export async function fetchActorDetail(username: string, name: string): Promise<ActorDetail | null> {
    try {
        const { data } = await getJson<{ data: ActorDetail }>(`${API}/acts/${username}~${name}`);
        return data;
    } catch {
        return null;
    }
}

export { sleep };
