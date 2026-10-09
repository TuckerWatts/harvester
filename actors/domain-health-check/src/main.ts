// Domain Health Check: DNS, email security (SPF, DMARC, DKIM), SSL certificate and RDAP registration
// for a list of domains, with a 0-100 score and plain-language issues. One charged row per domain.
import { Actor, log } from 'apify';
import { assess, emptyRegistration, normalizeDomain } from './checks.js';
import { Charger } from './lib/charge.js';
import { TargetError } from './lib/errors.js';
import { PoliteClient } from './lib/http.js';
import { finish, runTargets } from './lib/runner.js';
import { checkDns, checkEmail, checkSsl, Doh, Rdap, type Reason } from './lookup.js';

export interface Input {
    domains: string[];
    checkRegistration?: boolean;
}

// PPE event names must match the Actor's pricing in the Apify Console.
const RESULT_EVENT = 'domain';
const MAX_TARGETS = 1000;
const USER_AGENT = 'Mozilla/5.0 (compatible; DomainHealthCheck/0.1; +https://apify.com/harvestworks/domain-health-check)';

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({ domains: [] } as Input);
// Dedupe by registrable domain; keep inputs that don't parse so they come back as error rows.
const byDomain = new Map<string, string>();
for (const raw of (input.domains ?? []).map((s) => String(s).trim()).filter(Boolean)) {
    const key = normalizeDomain(raw) ?? raw;
    if (!byDomain.has(key)) byDomain.set(key, raw);
}
const targets = [...byDomain.values()];
if (targets.length === 0) await Actor.fail('Input "domains" is empty. Add at least one domain, e.g. "example.com".');
if (targets.length > MAX_TARGETS) await Actor.fail(`Too many domains (${targets.length}). The limit is ${MAX_TARGETS} per run; split them across runs.`);

// Public APIs meant for programmatic use: no robots.txt check.
const doh = new Doh(new PoliteClient({ userAgent: USER_AGENT, delayMs: 20, timeoutMs: 15_000, maxAttempts: 3 }));
// RDAP registries throttle: at most one request per second per registry, Retry-After honored.
const rdap = new Rdap(new PoliteClient({ userAgent: USER_AGENT, delayMs: 1_000, timeoutMs: 20_000, maxAttempts: 4, log: (m) => log.info(m) }), (m) => log.warning(m));
const checkRegistration = input.checkRegistration ?? false;
const charger = new Charger(RESULT_EVENT);

const summaries = await runTargets(targets, {
    charger,
    concurrency: 5,
    handle: async (raw) => {
        const domain = normalizeDomain(raw);
        if (!domain) throw new TargetError<Reason>('invalid_input', `"${raw}" is not a domain or URL with a public domain name.`);
        const [{ dns, exists }, registration] = await Promise.all([checkDns(doh, domain), checkRegistration ? rdap.lookup(domain) : emptyRegistration('skipped')]);
        if (!exists && registration.lookup !== 'ok') throw new TargetError<Reason>('not_found', `${domain} does not exist in DNS (NXDOMAIN) and has no registration record.`);
        const [email, ssl] = await Promise.all([checkEmail(doh, domain, dns), checkSsl(domain, dns)]);
        const { score, grade, issues } = assess(dns, email, ssl, registration);
        const row = {
            type: 'domain',
            domain,
            input: raw,
            score,
            grade,
            issues: issues.map((i) => i.message),
            issueCounts: {
                high: issues.filter((i) => i.severity === 'high').length,
                medium: issues.filter((i) => i.severity === 'medium').length,
                low: issues.filter((i) => i.severity === 'low').length,
            },
            dns,
            email,
            ssl,
            registration,
            checkedAt: new Date().toISOString(),
        };
        const pushed = await charger.push([row]);
        return { target: domain, status: 'ok', results: pushed, message: `score ${score}` };
    },
});

await finish(summaries, charger, 'domain reports');
