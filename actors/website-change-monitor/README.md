# Website Change Monitor — Get Alerts When a Page Changes

Watch any public web page and get told **only when its text really changes**, with the exact lines that were added and removed. Point it at competitor pricing pages, terms of service and privacy policies, changelogs, careers pages or docs, schedule it, and each run returns just the pages that changed.

- **Real changes, not noise.** Reads the page's main text (no scripts, styles, menus, headers or footers), and lets you ignore dates, counters and widgets with regex patterns or CSS selectors. Tiny edits under your threshold add up instead of pinging you.
- **Line-by-line diffs.** Every change row lists the added and removed lines, a `+12 lines, −3 lines` summary and a change ratio, ready for Slack, email or an AI agent to summarize.
- **Pay only for changes.** The first check of a page (the baseline) is free, unchanged pages are free, errors are free. A quiet day costs just the run start.
- **Cheap and polite.** Plain HTTP, no browser, no proxies, no login. Respects robots.txt and spaces requests to the same site.
- **Never crashes on a bad page.** Pages it can't read come back as free `error` rows that say why (robots.txt, login wall, bot check, 404, timeout).

## What you can do with it

- Get alerted when a competitor changes its pricing page or plans.
- Track changes to a vendor's terms of service, privacy policy or SLA.
- Follow a product's changelog, release notes or status page without RSS.
- Watch a company's careers page for new openings, or docs pages for API changes.
- Feed page changes to an AI agent that explains what changed and why it matters.

## How to use it

1. Add the pages to watch (up to 200). Optionally narrow each one with a CSS selector.
2. Run it once: you get a free `baseline` row per page, so you can check what text it reads.
3. **Schedule it** (Apify Console → Schedules, e.g. hourly or daily) with the same input. Every later run compares each page with the last saved version and returns a `change` row only for pages that changed.

Snapshots are kept in a named key-value store (`website-change-monitor-state`) in your Apify account, one per page URL + selector, so they persist across runs, schedules and tasks. Changing a page's selector starts a new baseline for it; changing ignore patterns or the threshold does not.

## Input

| Field | Required | Description |
|---|---|---|
| `urls` | yes | Page URLs, one per line, up to 200. Add `\| selector` to watch part of a page: `https://acme.com/pricing \| .pricing-table`. |
| `cssSelector` | no | CSS selector applied to every page (a per-URL selector overrides it). Empty: the page's main content (its `<main>` or single `<article>`, else the body), minus nav, header, footer, scripts and styles. |
| `excludeSelector` | no | CSS selector for elements to drop first, e.g. `#cookie-banner, .related-posts`. |
| `ignorePatterns` | no | Regexes for noise, matched case-insensitively within each line; the matched text is removed before comparing, e.g. `last updated: .*`. |
| `minChangeChars` | no | Report a change only when added + removed lines total at least this many characters. Default `10`. Smaller edits accumulate until they pass it. |
| `emitUnchanged` | no | Also return a free `unchanged` row per page that didn't change. Default `false` (on in the Console form so a test run always shows rows). |

```json
{
  "urls": [
    "https://competitor.example/pricing | .pricing-table",
    "https://vendor.example/legal/terms",
    "https://product.example/changelog | main"
  ],
  "excludeSelector": "#cookie-banner, .testimonials",
  "ignorePatterns": ["last updated: .*", "\\d+ customers"],
  "minChangeChars": 10
}
```

## Output

A page that changed since the last run:

```json
{
  "type": "change",
  "url": "https://competitor.example/pricing",
  "selector": ".pricing-table",
  "title": "Pricing | Competitor",
  "checkedAt": "2026-10-07T09:00:04.512Z",
  "previousCheckedAt": "2026-10-06T09:00:03.977Z",
  "summary": "+2 lines, −1 line",
  "changeRatio": 0.1154,
  "addedCount": 2,
  "removedCount": 1,
  "addedLines": ["$59 / month", "Audit log"],
  "removedLines": ["$49 / month"],
  "linesTruncated": false,
  "approximateDiff": false,
  "newTextHash": "9f2c…",
  "previousTextHash": "41ab…"
}
```

The first check of a page (free):

```json
{
  "type": "baseline",
  "url": "https://vendor.example/legal/terms",
  "selector": null,
  "title": "Terms of Service",
  "checkedAt": "2026-10-06T09:00:03.977Z",
  "textHash": "41ab…",
  "lineCount": 214,
  "charCount": 18342,
  "textPreview": "Terms of Service\nEffective date: …"
}
```

- `addedLines` / `removedLines` are in page order, capped at 50 lines each and 500 characters per line; `addedCount` / `removedCount` are the full counts and `linesTruncated` says when the lists were cut. A moved line shows up as removed and added.
- `changeRatio` is changed lines ÷ (old lines + new lines), from 0 to 1. Use it to rank or filter (e.g. ignore changes under 0.01).
- `previousCheckedAt` is the previous check of the page; the change happened between it and `checkedAt`.
- `approximateDiff` is `true` only for very large rewrites (over 2,000 changed lines), where the lists show which lines appeared and disappeared without exact order.
- `finalUrl` appears when the page redirected. `previousTitle` appears when the page title changed. `warning` on a baseline means very little text was found (the page probably needs JavaScript, or the selector is too narrow).
- Hashes are SHA-256 of the compared text (after ignore patterns). All timestamps are UTC.

### Errors: free rows

```json
{ "type": "error", "target": "https://shop.example/account", "reason": "blocked", "message": "https://shop.example refused access (HTTP 403). The page may need a login or block automated visitors; this Actor does not bypass that." }
```

`reason` is one of `invalid_input`, `robots_disallowed`, `blocked`, `not_found`, `http_error`, `rate_limited`, `network_error`, `unsupported_content`, `too_large`, `selector_not_found`. A page that errors keeps its last snapshot, so nothing is lost. A run summary (changed, unchanged, baselines, errors per page) is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event:

- **$0.005 per run**, however many pages it checks.
- **$0.01 per detected change** (`change` row).
- `baseline`, `unchanged` and `error` rows are free.

So watching 50 pages daily where 2 change costs one start fee plus two changes that day. Set a **maximum charge per run** to cap spending: when the run reaches it, it stops cleanly and the changes it couldn't report are reported on the next run.

## Limits

- **No JavaScript.** Pages are fetched with plain HTTP, so content that only appears after scripts run (many single-page apps) isn't seen. The baseline row warns when a page has almost no text.
- **Public pages only.** No logins, cookies or paywalls. Pages behind a login, a bot check (Cloudflare, Akamai, etc.) or a robots.txt disallow are reported as `blocked` or `robots_disallowed`, never worked around.
- **Text only.** Images, styling and layout changes aren't tracked (image alt text is). Ignore patterns work within a single line of text.
- Up to 200 pages per run, 5 MB per page; the first 20,000 lines of a page are compared. HTML, plain text, XML and JSON pages are supported; PDFs and other files are not.
- About one request per second per site, or slower when the site's robots.txt asks for a `Crawl-delay` (up to 30 seconds). Several sites are checked in parallel; `Retry-After` is honored. 20-second timeout per page.
- Works on the free Apify plan; the free plan's monthly usage credit limits how many runs you can afford, not what a run can do.

## Use with AI agents

Input is a list of URLs; output rows are flat with a fixed `type` (`change`, `baseline`, `unchanged`, `error`) and fixed error `reason` codes. An agent can call it with just `urls`, then summarize `addedLines` and `removedLines` for each `change` row.
