# Website Tech Stack Detector — Platforms, Analytics, Payments

Give it a list of websites and get back, for each one, the technologies it runs: e-commerce platform or CMS, analytics, tag managers, ad pixels, payment providers, chat widgets, CDN and hosting, consent banners, A/B testing tools and more. **300+ technologies**, one clean JSON row per site, with the evidence for every detection.

- **Fast and cheap: no browser.** One polite request per site (plus robots.txt). Up to 1,000 sites per run.
- **Evidence, not guesses.** Every technology comes with a confidence level and a short reason, e.g. `script src cdn.shopify.com/s/files/…` or `header x-vercel-id`, so you can trust or check each one.
- **Agent-friendly output.** A `platform` field (Shopify, WordPress, Webflow…), a `categories` summary, and a full `technologies` list.
- **Never crashes on a bad input.** Sites that can't be read come back as free `error` rows that say why.

## What you can do with it

- Build lead lists: find which prospects run Shopify, WooCommerce or Magento, or which use a competitor's tool (Klaviyo, Intercom, Hotjar, OneTrust…).
- Qualify accounts before outreach: "Does this store use Klarna or Afterpay? Which analytics and email tools?"
- Audit a portfolio of sites for tracking pixels, consent banners and outdated libraries (versions are reported when the site exposes them).
- Let an AI agent answer "what is example.com built with?" in one call.

## Input

| Field | Required | Description |
|---|---|---|
| `urls` | yes | Domains or URLs, e.g. `allbirds.com`, `https://www.python.org`. Only the homepage of each site is analyzed; paths are ignored and duplicates are merged. Up to 1,000 per run. |

```json
{
  "urls": ["wordpress.org", "webflow.com", "react.dev", "allbirds.com"]
}
```

## Output

One row per website:

```json
{
  "type": "site",
  "input": "wordpress.org",
  "url": "https://wordpress.org/",
  "finalUrl": "https://wordpress.org/",
  "statusCode": 200,
  "title": "Blog Tool, Publishing Platform, and CMS – WordPress.org",
  "platform": "WordPress",
  "technologyCount": 5,
  "technologies": [
    { "name": "WordPress", "category": "cms", "confidence": "high", "evidence": "meta generator: WordPress 7.2-alpha-64233", "version": "7.2" },
    { "name": "Google Tag Manager", "category": "tag-manager", "confidence": "high", "evidence": "inline script: googletagmanager.com/gtm.js?id='+i+dl", "version": null },
    { "name": "Google Fonts", "category": "fonts", "confidence": "high", "evidence": "link href fonts.googleapis.com/", "version": null },
    { "name": "Nginx", "category": "web-server", "confidence": "high", "evidence": "header server: nginx", "version": null },
    { "name": "PHP", "category": "backend", "confidence": "high", "evidence": "implied by WordPress", "version": null }
  ],
  "categories": {
    "cms": ["WordPress"],
    "tag-manager": ["Google Tag Manager"],
    "fonts": ["Google Fonts"],
    "web-server": ["Nginx"],
    "backend": ["PHP"]
  },
  "htmlTruncated": false,
  "scrapedAt": "2026-10-07T21:10:00.000Z"
}
```

- `platform` is the main site platform: an e-commerce platform first (Shopify, WooCommerce, BigCommerce, Magento…), then a site builder (Webflow, Wix, Squarespace, Framer…), a CMS (WordPress, Drupal, HubSpot CMS, Contentful…) or a static site generator. `null` for custom-built sites.
- `categories` lists only categories with at least one hit. Category keys: `cms`, `ecommerce`, `site-builder`, `static-site-generator`, `js-framework`, `js-library`, `ui-framework`, `analytics`, `tag-manager`, `advertising`, `marketing` (email, SMS, popups, loyalty), `payments`, `chat-support`, `reviews`, `personalization`, `ab-testing`, `consent`, `fonts`, `cdn`, `hosting`, `web-server`, `backend`, `monitoring`, `security`, `search`, `video`, `accessibility`, `maps`, `forms-scheduling`, `translation`.
- `confidence` is `high` for a response header, cookie name, generator tag, loaded script/stylesheet/iframe, or inline loader snippet, and for anything seen two independent ways. `medium` for a page marker or a bare `preconnect` hint. `evidence: "implied by X"` means it follows from another detection (e.g. Next.js → React).
- `version` is filled only when the site exposes it (generator tag, `Server` header, versioned file name); otherwise `null`.
- `finalUrl` is where the homepage redirected to. `htmlTruncated` is `true` when the page was larger than 1.5 MB and only the first 1.5 MB was read.
- Only cookie **names** are read (e.g. `_shopify_y`), never their values.

### Errors: free rows

```json
{ "type": "error", "target": "etsy.com", "reason": "blocked", "message": "https://etsy.com refused access (HTTP 403, DataDome). This Actor does not bypass blocks." }
```

`reason` is one of `invalid_input`, `robots_disallowed`, `blocked`, `rate_limited`, `not_found`, `http_error`, `network_error`. A per-site run summary is saved to the `OUTPUT` record of the run's key-value store.

## Pricing

Pay per event: **$0.002 per site analyzed**, plus $0.002 per run start. `error` rows are free: you don't pay for sites that are blocked, offline or disallowed by robots.txt.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly, keeps everything already delivered, and says so in the status message.

## Limits

- **Homepage only.** Technologies used only on other pages (checkout, blog, app) won't show up.
- **No browser.** Technologies that are injected only by JavaScript after the page loads (for example, tags fired from inside Google Tag Manager, or React in a fully client-rendered app) can be missed. Server-rendered markers, script tags, headers and inline loaders are all read.
- **Polite by design.** It checks each site's robots.txt and skips sites that disallow the homepage (`robots_disallowed`). It waits at least one second between requests to the same site and honors `Retry-After`. It never tries to get around a bot check, CAPTCHA or block: those sites come back as `blocked`. Large retail and news sites often block automated requests.
- Up to 1,000 websites per run, on any Apify plan including the free plan (the free plan's monthly credit is the only cap). Pages are read up to 1.5 MB.
- Public pages only: no logins. It reports the software a site uses, never personal data.

## Use with AI agents

The input and output are flat and predictable. Every row has `type` (`site` or `error`), every error has a fixed `reason` code, and every technology has a fixed `category`. An agent can call this Actor with just `urls` and read `platform` or `categories` directly.
