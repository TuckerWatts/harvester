// Minimal robots.txt matcher: longest-match Allow/Disallow with * and $ wildcards,
// using the most specific user-agent group that names us, else the `*` group.

interface Rule {
    allow: boolean;
    pattern: string;
}

function groupsFor(robotsTxt: string): Map<string, Rule[]> {
    const groups = new Map<string, Rule[]>();
    let agents: string[] = [];
    let lastWasAgent = false;
    for (const rawLine of robotsTxt.split(/\r?\n/)) {
        const line = rawLine.replace(/#.*/, '').trim();
        const idx = line.indexOf(':');
        if (idx === -1) continue;
        const key = line.slice(0, idx).trim().toLowerCase();
        const value = line.slice(idx + 1).trim();
        if (key === 'user-agent') {
            if (!lastWasAgent) agents = [];
            agents.push(value.toLowerCase());
            for (const a of agents) if (!groups.has(a)) groups.set(a, []);
            lastWasAgent = true;
        } else if (key === 'allow' || key === 'disallow') {
            lastWasAgent = false;
            if (key === 'disallow' && value === '') continue;
            for (const a of agents) groups.get(a)!.push({ allow: key === 'allow', pattern: value });
        } else {
            lastWasAgent = false;
        }
    }
    return groups;
}

/** Crawl-delay in seconds for `agentToken` (its own group, else `*`), or null when none is set. */
export function crawlDelaySec(robotsTxt: string, agentToken: string): number | null {
    const delays = new Map<string, number>();
    let agents: string[] = [];
    let lastWasAgent = false;
    for (const rawLine of robotsTxt.split(/\r?\n/)) {
        const line = rawLine.replace(/#.*/, '').trim();
        const idx = line.indexOf(':');
        if (idx === -1) continue;
        const key = line.slice(0, idx).trim().toLowerCase();
        const value = line.slice(idx + 1).trim();
        if (key === 'user-agent') {
            if (!lastWasAgent) agents = [];
            agents.push(value.toLowerCase());
            lastWasAgent = true;
        } else {
            lastWasAgent = false;
            const n = Number(value);
            if (key === 'crawl-delay' && Number.isFinite(n) && n > 0) for (const a of agents) delays.set(a, n);
        }
    }
    return delays.get(agentToken.toLowerCase()) ?? delays.get('*') ?? null;
}

function toRegex(pattern: string): RegExp {
    const anchored = pattern.endsWith('$');
    const body = (anchored ? pattern.slice(0, -1) : pattern)
        .split('*')
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*');
    return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** Returns true when `path` (including query string) may be fetched by `agentToken`. */
export function isAllowed(robotsTxt: string, path: string, agentToken: string): boolean {
    const groups = groupsFor(robotsTxt);
    const token = agentToken.toLowerCase();
    const rules = groups.get(token) ?? groups.get('*') ?? [];
    let best: Rule | null = null;
    for (const rule of rules) {
        if (!toRegex(rule.pattern).test(path)) continue;
        if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) {
            best = rule;
        }
    }
    return best ? best.allow : true;
}
