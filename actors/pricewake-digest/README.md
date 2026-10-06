# Pricewake Daily Digest (private)

Backend job for [Pricewake](https://pricewake.pages.dev). Not published on the Store.

Once a day (Apify schedule) it:
1. Loads subscribers from `GET /api/admin/subscribers` on the Pricewake site.
2. Checks every competitor store once, with the same polite client as Shopify Store Monitor (`src/shopify/`, copied; run `npm run sync-shopify` after changing the monitor).
3. Diffs against the store's last snapshot (named key-value store `pricewake-digest-state`).
4. Posts each subscriber's digest to `POST /api/admin/digests`; the site shows it at `/d/<token>` and in an RSS feed.

Env: `PRICEWAKE_API_URL`, `PRICEWAKE_ADMIN_SECRET` (Apify secret `pricewakeAdminSecret`, same value as the Pages secret `ADMIN_SECRET`).
