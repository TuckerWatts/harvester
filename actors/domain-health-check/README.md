# Domain Health Check — DNS, Email Security, SSL & Domain Age

Check up to 1,000 domains in one run and get one clean JSON row per domain: DNS records, email security (SPF, DMARC, DKIM), the SSL certificate (issuer, expiry, name match, TLS version), and, optionally, registration dates from RDAP (domain age, expiry, registrar), plus a **0–100 score** and a list of **plain-language issues** like "No DMARC record" or "SSL certificate expires in 9 days".

- **Official sources, no scraping.** DNS over HTTPS (Cloudflare, falling back to Google Public DNS), a direct TLS handshake on port 443, and each registry's public RDAP service. No browser, no proxies, no login.
- **Answers, not just records.** Every row has a score, a grade and a ready-to-send list of issues, most severe first. The raw records are there too.
- **Built for bulk and for agents.** Same fields on every row, `null` instead of missing. Paste URLs or subdomains; they are reduced to the registrable domain and de-duplicated.
- **Never crashes on a bad input.** Typos, unregistered domains and rate limits come back as free `error` rows that say what happened.

## What you can do with it

- Audit email deliverability and spoofing protection (SPF, DMARC, DKIM) across all your clients' or portfolio domains.
- Catch SSL certificates and domain registrations that are about to expire before they take a site down.
- Score a list of prospect or vendor domains for basic security hygiene (MSP, agency or due-diligence work).
- Check how old a domain is and who its registrar is, e.g. to flag newly registered lookalike domains.

## Input

| Field | Required | Description |
|---|---|---|
| `domains` | yes | Domains, hostnames or URLs, e.g. `example.com`, `https://www.example.co.uk/page`. Reduced to the registrable domain (`example.co.uk`). Up to 1,000 per run. |
| `checkRegistration` | no | Look up registrar and dates via RDAP. Default `false`. Some registries' terms (e.g. Verisign for `.com`/`.net`) prohibit high-volume automated lookups, so turn it on only for modest lists. |

```json
{
  "domains": ["example.com", "apify.com", "bbc.co.uk"]
}
```

## Output

One row per domain (`type: "domain"`):

```json
{
  "type": "domain",
  "domain": "apify.com",
  "input": "https://www.apify.com/store",
  "score": 100,
  "grade": "A",
  "issues": [],
  "issueCounts": { "high": 0, "medium": 0, "low": 0 },
  "dns": {
    "a": ["3.170.42.68", "3.170.42.76"],
    "aaaa": ["2600:9000:2870:400:9:a03e:6540:93a1"],
    "mx": [{ "priority": 1, "host": "aspmx.l.google.com" }, { "priority": 5, "host": "alt1.aspmx.l.google.com" }],
    "ns": ["ns-1225.awsdns-25.org", "ns-449.awsdns-56.com"],
    "txt": ["v=spf1 a mx include:_spf.google.com include:mailgun.org -all", "google-site-verification=..."],
    "caa": ["0 issue \"letsencrypt.org\"", "0 issue \"amazonaws.com\""],
    "dnssec": true
  },
  "email": {
    "mxPresent": true,
    "spf": {
      "record": "v=spf1 a mx include:_spf.google.com include:mailgun.org -all",
      "multipleRecords": false,
      "all": "-all",
      "policy": "fail",
      "redirect": null,
      "includes": ["_spf.google.com", "mailgun.org"],
      "lookupCount": 4
    },
    "dmarc": {
      "record": "v=DMARC1; p=reject; sp=reject; pct=100; rua=mailto:*@apify.com; ri=604800",
      "multipleRecords": false,
      "policy": "reject",
      "subdomainPolicy": "reject",
      "pct": 100,
      "hasRua": true,
      "hasRuf": false,
      "ruaDomains": ["apify.com"]
    },
    "dkimSelectorsFound": ["google"]
  },
  "ssl": {
    "host": "apify.com",
    "httpsAvailable": true,
    "error": null,
    "issuer": "Amazon",
    "subject": "*.apify.com",
    "validFrom": "2026-07-03T00:00:00.000Z",
    "validTo": "2027-01-16T23:59:59.000Z",
    "daysUntilExpiry": 100,
    "coversHost": true,
    "trusted": true,
    "trustError": null,
    "protocol": "TLSv1.3",
    "subjectAltNames": ["*.apify.com", "apify.com"]
  },
  "registration": {
    "lookup": "ok",
    "registrar": "Amazon Registrar, Inc.",
    "registrarIanaId": "468",
    "createdAt": "2009-06-02T17:14:10.000Z",
    "updatedAt": "2026-05-16T16:53:04.000Z",
    "expiresAt": "2035-06-02T17:14:10.000Z",
    "domainAgeDays": 6336,
    "daysUntilExpiry": 3159,
    "status": ["client transfer prohibited"],
    "rdapUrl": "https://rdap.verisign.com/com/v1/domain/apify.com"
  },
  "checkedAt": "2026-10-08T01:00:26.611Z"
}
```

- **`score`** starts at 100 and loses a fixed number of points per issue (e.g. no DMARC −15, SPF `+all` −20, certificate expiring within 14 days −15, no HTTPS −20, no CAA −2). **`grade`**: A ≥ 90, B ≥ 80, C ≥ 70, D ≥ 60, else F.
- **`issues`** are sentences you can paste into a report, most severe first. `issueCounts` splits them into high, medium and low.
- **SPF**: `all` is the qualifier on the `all` mechanism (`-all` fail, `~all` softfail, `?all` neutral, `+all` pass) or `null` if there is none. `lookupCount` counts top-level mechanisms that need a DNS lookup (nested includes are not followed); receivers give up above 10.
- **DMARC**: read from `_dmarc.<domain>`. Report mailbox names are masked (`mailto:*@apify.com`); `ruaDomains` shows where aggregate reports go.
- **DKIM**: only common selectors are tried (`google`, `selector1`, `selector2`, `k1`, `default`). DKIM selectors can't be listed through DNS, so an empty `dkimSelectorsFound` does **not** mean DKIM is missing, and it never counts against the score.
- **SSL**: the certificate is read from the bare domain, or from `www.<domain>` if the bare domain has no HTTPS (`ssl.host` says which). `coversHost` is whether the certificate's names match that host; `trusted` is whether the chain verifies against the standard public CA store. When no certificate could be read, `httpsAvailable` is `false` and `error` holds the reason (`ECONNREFUSED`, `timeout`, `no_address`, ...).
- **Registration**: `lookup` is `ok`, `unsupported_tld` (the registry runs no RDAP service, e.g. `.de`, `.io`, `.ch`), `not_found`, `error` (registry unavailable) or `skipped`. Only the registrar's name and IANA ID, lifecycle dates and status codes are kept; registrant and contact data is never returned.
- **`dnssec`** is `true` when the resolver validated the domain's answers with DNSSEC.
- All dates are ISO 8601 UTC; day counts are whole days from the time of the check. A field that couldn't be read is `null` (or `[]` for lists), never missing.

### Errors: free rows

```json
{ "type": "error", "target": "nope-zzq81-doesnotexist.com", "reason": "not_found", "message": "nope-zzq81-doesnotexist.com does not exist in DNS (NXDOMAIN) and has no registration record." }
```

`reason` is one of `invalid_input`, `not_found`, `rate_limited`, `network_error`. A run summary with each domain's status and score is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event: **$0.003 per domain checked**, plus **$0.002 per run start**. `error` rows are free, and a domain you list twice (or as two URLs on the same domain) is checked and charged once.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly, keeps everything already delivered, and says so in the status message.

## Limits

- Up to 1,000 domains per run; split bigger lists across runs. The free Apify plan works with the same limit; your plan's usage credit is the only cap.
- Registrable domains only: `blog.example.com` is checked as `example.com`. Shared-hosting suffixes on the Public Suffix List's private section (e.g. `github.io`) are treated as the domain itself.
- RDAP registration data is available for all generic TLDs (`.com`, `.org`, `.dev`, ...) and many ccTLDs (`.uk`, `.fr`, `.nl`, ...), but not for registries that don't run RDAP (`.de`, `.io`, `.ch` and others): those rows have `lookup: "unsupported_tld"` and `null` dates, and are still full reports otherwise.
- Requests are polite: at most one RDAP request per second per registry (honoring `Retry-After`), and DNS queries are paced. A registry that keeps rate-limiting returns a free `rate_limited` error row for that domain; the run continues. It never tries to get around a limit. About 1,000 `.com` domains take roughly 17 minutes with registration on, a few minutes with it off (the default).
- Public data only: DNS, a public TLS handshake and public registry data. No personal data: contact details from RDAP are dropped and mailbox names in TXT and DMARC records are masked.
- This is a hygiene check, not a penetration test: it does not scan ports, crawl pages, or test mail servers.

## Use with AI agents

The input and output are flat and predictable. The `type` field on every row tells reports and errors apart, every error has a fixed `reason` code, and every report has the same fields with `null` for anything unknown. An agent can call this Actor with just `domains`, then sort on `score` or read `issues` directly.
