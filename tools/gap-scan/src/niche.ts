// Group Actors into niches: (platform, data type), derived from the title and name.
// Heuristic by design; the report lists incumbents so a human can sanity-check each grouping.

const NOISE = new Set([
    'scraper', 'scrapers', 'scraping', 'extractor', 'extract', 'crawler', 'crawl', 'api', 'tool', 'actor', 'data',
    'fast', 'faster', 'fastest', 'cheap', 'cheapest', 'lowcost', 'best', 'advanced', 'bulk', 'mass', 'pro', 'free', 'ultimate',
    'all', 'in', 'one', 'the', 'and', 'or', 'for', 'from', 'of', 'to', 'with', 'by', 'a', 'an', 'your', 'any', 'on',
    'no', 'cookies', 'cookie', 'login', 'ppr', 'ppe', 'pay', 'per', 'result', 'results', 'event', 'unlimited', 'limits',
    'v2', 'v3', 'lite', 'plus', 'new', 'simple', 'easy', 'official', 'powerful', 'reliable', 'complete', 'full', 'smart',
    'real', 'time', 'realtime', 'only', 'just', 'most', 'comprehensive', 'detailed', 'details', 'detail', 'info', 'information',
    'my', 'x', 'k', '1k', 'usd', 'rate', 'ai', 'mcp', 'server', 'monitor', 'tracker', 'finder', 'search', 'downloader',
]);

// Tokens that mean the same platform.
const ALIASES: Record<string, string> = {
    tweet: 'twitter', tweets: 'twitter', 'x.com': 'twitter', xcom: 'twitter',
    xiaohongshu: 'rednote', meta: 'facebook', fb: 'facebook', ig: 'instagram', yt: 'youtube',
    'google-maps': 'google maps', gmaps: 'google maps', 'amazon.com': 'amazon', 'ebay.com': 'ebay',
};

// Platforms whose second word distinguishes a separate product (Google Maps vs Google News).
const COMPOUND_PREFIXES = new Set(['google', 'apple', 'app', 'play', 'product', 'yahoo', 'microsoft', 'bing', 'amazon']);

// Data types, checked in order; first match wins.
const DATA_TYPES: [string, RegExp][] = [
    ['reviews', /\breviews?\b|\bratings?\b/],
    ['jobs', /\bjobs?\b|\bvacanc|\bcareers?\b/],
    ['comments', /\bcomments?\b|\breplies\b/],
    ['followers', /\bfollow(ers|ing)\b/],
    ['ads', /\bads?\b|\bad library\b|\badvertis/],
    ['transcripts', /\btranscripts?\b|\bsubtitles?\b|\bcaptions?\b/],
    ['hashtags', /\bhashtags?\b/],
    ['emails', /\bemails?\b|\bcontacts?\b|\bphones?\b/],
    ['profiles', /\bprofiles?\b|\busers?\b|\bchannels?\b|\bcreators?\b/],
    ['products', /\bproducts?\b|\bprices?\b|\bpricing\b|\bcatalog\b|\bsku\b|\bshop\b/],
    ['listings', /\blistings?\b|\bproperties\b|\bproperty\b|\brentals?\b|\bhomes?\b|\bhotels?\b/],
    ['companies', /\bcompan(y|ies)\b|\bbusiness(es)?\b|\bfirms?\b/],
    ['news', /\bnews\b|\barticles?\b/],
    ['posts', /\bposts?\b|\breels?\b|\bvideos?\b|\bshorts\b|\bstories\b|\bthreads\b/],
    ['events', /\bevents?\b|\bmatch(es)?\b|\bfixtures?\b|\bodds\b/],
];

export function tokens(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/\(([^)]*)\)/g, ' $1 ')
        .replace(/[^\p{L}\p{N}.\s-]/gu, ' ')
        .split(/[\s|/,:+]+/)
        .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
        .filter(Boolean);
}

// Platforms recognised anywhere in the title ("Profile Scraper for LinkedIn"), in priority order.
const KNOWN_PLATFORMS = [
    'linkedin', 'instagram', 'tiktok', 'threads', 'facebook', 'twitter', 'youtube', 'reddit', 'pinterest',
    'rednote', 'douyin', 'telegram', 'shopify', 'amazon', 'ebay', 'etsy', 'walmart', 'zillow', 'indeed', 'glassdoor',
];

export function platformOf(title: string, name = ''): string {
    const toks = tokens(title).map((t) => ALIASES[t] ?? t);
    if (toks.includes('google') && toks.includes('maps')) return 'google maps';
    const known = KNOWN_PLATFORMS.find((p) => toks.includes(p));
    if (known) return known;
    const sig = toks.filter((t) => !NOISE.has(t) && !/^\d/.test(t) && !/^[$€]/.test(t));
    const fallback = tokens(name.replace(/-/g, ' ')).filter((t) => !NOISE.has(t));
    const list = sig.length ? sig : fallback;
    const first = list[0];
    if (!first) return 'unknown';
    const second = list[1];
    if (COMPOUND_PREFIXES.has(first) && second && !dataTypeOf(second)) {
        return first === 'google' && second === 'serp' ? 'google search' : `${first} ${second}`;
    }
    if (first === 'google') return 'google search';
    return first.replace(/\.(com|net|org|io|co|de|fr|uk|es|it|ru|pl|in|br)$/, '');
}

export function dataTypeOf(text: string): string | null {
    const t = text.toLowerCase();
    for (const [type, re] of DATA_TYPES) if (re.test(t)) return type;
    return null;
}

export function nicheOf(title: string, name = ''): { platform: string; dataType: string; key: string } {
    const platform = platformOf(title, name);
    const dataType = dataTypeOf(`${title} ${name.replace(/-/g, ' ')}`) ?? 'general';
    return { platform, dataType, key: `${platform} / ${dataType}` };
}
