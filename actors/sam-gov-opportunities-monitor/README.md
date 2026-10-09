# SAM.gov Contract Opportunities Monitor — New Federal Bids for Your NAICS & Keywords

Get new U.S. federal contract opportunities from SAM.gov that match your NAICS codes, keywords, set-asides, notice types and states. Schedule it and each run returns **only opportunities you haven't seen yet**.

- **Official source.** Uses SAM.gov's Get Opportunities Public API with your own free key. No scraping, no browser, no proxies.
- **Alerts, not dumps.** On a schedule you get only new bids and pay only for those. A run with nothing new costs just the run start.
- **One row per opportunity.** A notice that matches two of your NAICS codes or keywords is returned and charged once.
- **Easy on your key's quota.** Filters go to the API where it can take them and the rest are applied locally, so a typical daily run uses 1–3 of your key's requests.

## What you can do with it

- Get a daily list of new solicitations in your NAICS codes, e.g. "541512 small business set-asides in Virginia".
- Watch for sources-sought and presolicitation notices early, before the RFP drops.
- Track bids for your set-aside program (8(a), SDVOSB, WOSB, HUBZone).
- Feed new federal bids to Slack, email, a CRM, or an AI agent that drafts go/no-go summaries.

## Before you start: get a free SAM.gov API key

The SAM.gov API needs a key tied to your own SAM.gov account. It's free:

1. Sign in (or create an account) at [sam.gov](https://sam.gov). SAM.gov uses Login.gov.
2. Open **Account Details** from your profile menu.
3. Under **Public API Key**, request a key, then copy it. It is shown once.
4. Paste it into the **SAM.gov API key** input. Apify stores it encrypted; the Actor sends it only to `api.sam.gov` and never writes it to the dataset or logs.

**Key limits (set by SAM.gov, not by this Actor):** a personal key without a SAM.gov role allows about **10 requests a day**; with a role (e.g. you're registered as an entity user) it's about 1,000. Keys expire every **90 days**; SAM.gov's terms also say not to share your personal key with other people. If the key is wrong or expired, the run fails right away with a message saying so. If the daily limit is reached, the run stops cleanly, keeps what it found, and returns the rest next run.

## Input

| Field | Required | Description |
|---|---|---|
| `apiKey` | yes | Your SAM.gov public API key (secret). |
| `naicsCodes` | no | NAICS codes, e.g. `["541512", "541519"]`. Up to 20; one API request each. |
| `keywords` | no | Words or phrases that must appear in the title. Any one matches. Up to 20. |
| `noticeTypes` | no | Any of `solicitation`, `combined_synopsis_solicitation`, `presolicitation`, `sources_sought`, `special_notice`, `award_notice`, `justification`, `sale_of_surplus_property`, `intent_to_bundle`. Empty = all. |
| `setAsides` | no | SAM.gov set-aside codes: `SBA`, `SBP`, `8A`, `8AN`, `HZC`, `HZS`, `SDVOSBC`, `SDVOSBS`, `WOSB`, `WOSBSS`, `EDWOSB`, `EDWOSBSS`, `LAS`, `IEE`, `ISBEE`, `BICiv`, `VSA`, `VSS`. Empty = any. |
| `states` | no | Place-of-performance state codes, e.g. `["VA", "MD", "DC"]`. Empty = anywhere. |
| `postedWithinDays` | no | Only opportunities posted in the last N days, 1–365. Default `3`. |
| `onlyNew` | no | Skip opportunities a previous run with the same filters already returned. Default `true`. |
| `maxResults` | no | Stop after this many opportunities, 1–5000. Default `200`. |

```json
{
  "apiKey": "YOUR_SAM_GOV_KEY",
  "naicsCodes": ["541512"],
  "noticeTypes": ["solicitation", "combined_synopsis_solicitation", "sources_sought"],
  "setAsides": ["SBA"],
  "states": ["VA"],
  "postedWithinDays": 3
}
```

**Monitoring:** schedule this input daily. The first run returns the last 3 days; each later run returns only what's new.
**One-off search:** set `onlyNew` to `false` and `postedWithinDays` to the window you want.

**How many key requests a run uses:** one search per NAICS code (or, with no NAICS codes, one per keyword; with neither, one search in total), plus one more per extra 1,000 matches. Keep the lists short on a 10-a-day personal key.

## Output

One row per opportunity, newest first per search:

```json
{
  "type": "opportunity",
  "noticeId": "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "title": "Cybersecurity Support Services for Network Operations",
  "solicitationNumber": "W91QF5-26-R-0042",
  "agencyPath": "DEPT OF DEFENSE.DEPT OF THE ARMY.AMC.ACC.ACC-APG",
  "department": "DEPT OF DEFENSE",
  "noticeType": "Solicitation",
  "baseNoticeType": "Solicitation",
  "naicsCode": "541512",
  "classificationCode": "DJ01",
  "setAside": "SBA",
  "setAsideDescription": "Total Small Business Set-Aside (FAR 19.5)",
  "postedDate": "2026-10-05",
  "responseDeadline": "2026-11-04T14:00:00-04:00",
  "archiveDate": "2026-12-31",
  "active": true,
  "placeOfPerformance": { "city": "Aberdeen Proving Ground", "state": "MD", "zip": "21005", "country": "USA" },
  "award": null,
  "samUrl": "https://sam.gov/opp/a1b2c3d4e5f60718293a4b5c6d7e8f90/view",
  "descriptionUrl": "https://api.sam.gov/prod/opportunities/v1/noticedesc?noticeid=a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "additionalInfoUrl": null,
  "attachmentUrls": ["https://sam.gov/api/prod/opps/v3/opportunities/resources/files/0f1e2d3c4b5a/download"]
}
```

- `samUrl` is the public notice page on SAM.gov.
- `descriptionUrl` returns the full description text from the SAM.gov API; add `&api_key=YOUR_KEY` to open it. Your key is never included in the output.
- `responseDeadline` is the offer due date as SAM.gov publishes it (with time zone), or `null` when there isn't one.
- `award` is filled only on award notices (`date`, `number`, `amount`); the awardee is left out.
- `agencyPath` is SAM.gov's dot-separated department / sub-tier / office path; `department` is its first part.
- **No contact details.** Contracting officer names, emails and phone numbers are deliberately left out; open `samUrl` to see them.
- When an agency amends a notice, SAM.gov may publish it under a new `noticeId`, so the amended version shows up as a new row.

### Errors: free rows

```json
{ "type": "error", "target": "NAICS 541512", "reason": "quota_exceeded", "message": "Your SAM.gov API key has used up its daily request limit ..." }
```

`reason` is one of `quota_exceeded`, `invalid_input`, `rate_limited`, `network_error`. A per-search run summary is saved to the `OUTPUT` record of the run's key-value store. A missing or rejected API key fails the run with a clear message instead.

## Pricing

Pay per event: **$3 per 1,000 opportunities** ($0.003 each), plus $0.002 per run start. `error` rows are free, and with `onlyNew` you never pay twice for the same opportunity.

Set a **maximum charge per run** to cap spending. When the run reaches it, it stops cleanly and says so. Opportunities that didn't fit are returned on the next run.

## Limits

- Needs your own SAM.gov API key; its daily request limit (about 10 for a personal key) is the main limit. The Actor reads at most 5,000 records per search.
- Up to 20 NAICS codes and 20 keywords per run, and a look-back of up to 365 days.
- Keywords match the opportunity title only, not the full description.
- Only the latest version of each notice is returned (a SAM.gov API limit). Active notices are updated daily by SAM.gov.
- Public opportunity data only. Point-of-contact personal details are left out by design.
- About one request per second to `api.sam.gov`, honoring `Retry-After`. It never tries to get around a limit or block.

## Use with AI agents

The input and output are flat and predictable. The `type` field on every row tells opportunities and errors apart, and every error has a fixed `reason` code. An agent can call this Actor with just `apiKey` and one NAICS code.

Data source: [SAM.gov Get Opportunities Public API](https://open.gsa.gov/api/get-opportunities-public-api/) (U.S. General Services Administration). This Actor is not affiliated with or endorsed by GSA or SAM.gov.

> **Status: shelved (2026-10-09).** Never verified against the live SAM.gov API, Apify daily test cannot supply a key, and competitors have 0–2 users/month. Not pushed to Apify.
