// Guardrail fit per the project guardrails (public data only, no personal data, no anti-bot evasion). Conservative: when in doubt, exclude or flag.

export type Fit = { verdict: 'ok' | 'flag' | 'exclude'; reasons: string[] };

// Platforms where the data is predominantly about individuals, or access generally needs a login.
const EXCLUDED_PLATFORMS = new Set([
    'instagram', 'tiktok', 'facebook', 'twitter', 'linkedin', 'threads', 'reddit', 'snapchat', 'pinterest',
    'telegram', 'whatsapp', 'discord', 'douyin', 'rednote', 'weibo', 'vk', 'onlyfans', 'tinder', 'bluesky',
    'truecaller', 'kuaishou', 'bilibili', 'quora', 'medium', 'substack', 'patreon', 'twitch', 'kick',
    'skip', 'whitepages', 'spokeo', 'beenverified', 'truepeoplesearch', 'fastpeoplesearch', 'apollo', 'zoominfo',
    'lusha', 'rocketreach', 'hunter', 'leads', 'lead', 'likee', 'kwai', 'snack', 'vk', 'ok.ru', 'imo',
]);

// Text signals for personal data, contact harvesting, auth, or evasion.
const EXCLUDE_PATTERNS: [RegExp, string][] = [
    [/\bemails?\b|\bphone numbers?\b|\bcontact (details|info)\b|\bmobile numbers?\b/i, 'contact harvesting'],
    [/\bleads?\b|\bprospect/i, 'lead generation on people'],
    [/\bpeople\b|\bperson\b|\bskip ?trac|\bresumes?\b|\bcandidates?\b|\bemployees?\b/i, 'people data'],
    [/\bfollow(ers|ing)\b|\blikers\b|\bengagers\b|\bprofile reactions\b/i, 'individual social graph'],
    [/\bcaptcha\b|\bunblock|\bbypass\b|\bcloudflare\b|\banti-?bot\b|\bstealth\b/i, 'anti-bot evasion'],
    [/\bwatermark remov|\bsynthid\b|\bundetectable\b|\bhumaniz/i, 'provenance/detection evasion'],
    [/\bwith (login|cookies)\b|\bsession cookies?\b|\blogged[- ]in\b|\bpaywall/i, 'requires auth'],
];

// Big platforms whose terms are known or likely to restrict automated access. Not excluded here;
// Tucker decides per target after a terms review. Default at build time is skip.
const TOS_RISK = new Set([
    'amazon', 'google maps', 'google search', 'google', 'youtube', 'zillow', 'indeed', 'glassdoor', 'booking',
    'airbnb', 'tripadvisor', 'yelp', 'ebay', 'walmart', 'realtor', 'redfin', 'craigslist', 'etsy', 'aliexpress',
    'temu', 'shein', 'expedia', 'ticketmaster', 'stubhub', 'imdb', 'spotify', 'apple music', 'netflix', 'naukri',
    'stepstone', 'upwork', 'wechat', 'coles', 'woolworths', 'fiverr', 'similarweb', 'semrush', 'ahrefs', 'crunchbase', 'g2', 'capterra', 'trustpilot',
]);

// Sustained failure this high on a public site usually means the site is blocking scrapers.
const BLOCKING_FAIL_RATE = 0.3;

/** `texts` pairs each Actor's title+description with its share of the niche's monthly users. */
export function assessFit(platform: string, dataType: string, texts: { text: string; share: number }[], failRate = 0): Fit {
    const reasons: string[] = [];
    if (EXCLUDED_PLATFORMS.has(platform)) reasons.push(`platform "${platform}" is personal/social data`);
    if (dataType === 'emails' || dataType === 'followers') reasons.push(`data type "${dataType}" is personal data`);
    // A niche fails if Actors holding at least half its demand hit an exclusion pattern.
    for (const [re, why] of EXCLUDE_PATTERNS) {
        const share = texts.filter((t) => re.test(t.text)).reduce((a, t) => a + t.share, 0);
        if (share >= 0.5) reasons.push(why);
    }
    if (reasons.length) return { verdict: 'exclude', reasons };
    const flags: string[] = [];
    if (TOS_RISK.has(platform) || platform.startsWith('google ')) flags.push('terms likely restrict automated access; needs ToS review');
    if (failRate >= BLOCKING_FAIL_RATE) flags.push(`${Math.round(failRate * 100)}% run failure suggests the site blocks scrapers; verify polite access works first`);
    if (dataType === 'reviews' || dataType === 'comments') flags.push('output would include author names; strip personal fields');
    return { verdict: flags.length ? 'flag' : 'ok', reasons: flags };
}
