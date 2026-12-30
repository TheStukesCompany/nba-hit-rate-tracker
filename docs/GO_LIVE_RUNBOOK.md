# Ball Up Top — Production Go-Live Runbook

**Site:** `https://nba-hit-rate-tracker.netlify.app`  
**Netlify Site ID:** `e0807179-06aa-4526-974b-855f1ab6df92`  
**Repository:** `TheStukesCompany/nba-hit-rate-tracker`

---

## Pre-Flight Audit Summary

| System | Status | Notes |
| --- | --- | --- |
| Netlify Site Link | Configured | `.netlify/state.json` points to `e0807179-06aa-4526-974b-855f1ab6df92` |
| Netlify CLI / MCP Auth | **Requires User Action** | `netlify` CLI / `NETLIFY_AUTH_TOKEN` not authenticated in sandbox |
| Stripe MCP / CLI Auth | **Requires User Action** | Stripe MCP/CLI not connected; `STRIPE_*` keys not yet provisioned |
| Supabase Schema | Ready in Repo | [`supabase/schema.sql`](../supabase/schema.sql) defines tables, RPC, triggers, and RLS |
| Affiliate Links | Placeholder Defaults | [`netlify/functions/config.mjs`](../netlify/functions/config.mjs#L18-L23) falls back to bare homepages unless `AFFILIATE_*_URL` env vars are set |

---

## Step 1: Initialize Supabase (Database & Auth)

1. Create or open your project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**.
3. Paste the full contents of [`supabase/schema.sql`](../supabase/schema.sql) and click **Run**.
   - Creates tables: `player_games`, `team_games`, `slate_props`, `sync_runs`, `profiles`, `players`, `odds_snapshots`, `favorites` (plus `kpi_events` if added for funnel tracking).
   - Creates `get_player_hit_rates` RPC, `handle_new_user()` auth trigger, indexes, and Row Level Security policies.
4. Verify in **Table Editor** that all tables exist and RLS is enabled on `player_games`, `team_games`, `slate_props`, `sync_runs`, `profiles`, and `favorites`.
5. In **Project Settings → API**, copy:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** key → `SUPABASE_ANON_KEY`
   - **service_role** key → `SUPABASE_SERVICE_ROLE_KEY` (keep secret; server-only)
6. In **Authentication → URL Configuration**:
   - Set **Site URL** to `https://nba-hit-rate-tracker.netlify.app`
   - Add `https://nba-hit-rate-tracker.netlify.app/**` to **Redirect URLs**.

---

## Step 2: Create Stripe Products, Prices & Webhook

[`netlify/functions/create-checkout.mjs`](../netlify/functions/create-checkout.mjs) expects three recurring price IDs (7-day free trial is applied automatically in `subscription_data.trial_period_days: 7`):

| Plan | Price | Billing Interval | Netlify Env Var |
| --- | --- | --- | --- |
| **Ball Up Top Pro** | `$1.00` | Monthly (`month`) | `STRIPE_PRO_PRICE_ID` |
| **Ball Up Top Pro (Season Pass)** | `$10.00` | Annual / Season (`year`) | `STRIPE_PRO_ANNUAL_PRICE_ID` |
| **Ball Up Top Sharp +EV** | `$2.00` | Monthly (`month`) | `STRIPE_SHARP_PRICE_ID` |

### Option A: Stripe CLI (Recommended)

```bash
stripe login

# 1. Create Pro Monthly ($1/mo)
PRO_PROD=$(stripe products create --name="Ball Up Top Pro" --description="Full L10/L20/Season hit rates, all 8 markets, and slate filters" -d "metadata[tier]=pro" | jq -r '.id')
stripe prices create --product="$PRO_PROD" --unit-amount=100 --currency=usd -d "recurring[interval]=month"
# Copy the returned price id (price_...) -> STRIPE_PRO_PRICE_ID

# 2. Create Pro Season ($10/season)
stripe prices create --product="$PRO_PROD" --unit-amount=1000 --currency=usd -d "recurring[interval]=year"
# Copy the returned price id (price_...) -> STRIPE_PRO_ANNUAL_PRICE_ID

# 3. Create Sharp +EV ($2/mo)
SHARP_PROD=$(stripe products create --name="Ball Up Top Sharp +EV" --description="Pro features +EV edge finder, line movement, and sharp tools" -d "metadata[tier]=sharp" | jq -r '.id')
stripe prices create --product="$SHARP_PROD" --unit-amount=200 --currency=usd -d "recurring[interval]=month"
# Copy the returned price id (price_...) -> STRIPE_SHARP_PRICE_ID
```

### Option B: Stripe Dashboard

1. Switch Stripe Dashboard to **Live mode** (or Test mode for staging).
2. Go to **Product catalog → Add product** and create the three recurring prices above.
3. Copy your **Secret key** (`sk_live_...` or `sk_test_...`) → `STRIPE_SECRET_KEY`.
4. Go to **Developers → Webhooks → Add endpoint**:
   - **Endpoint URL:** `https://nba-hit-rate-tracker.netlify.app/api/stripe-webhook`
   - **Events to listen to** (all handled by [`netlify/functions/stripe-webhook.mjs`](../netlify/functions/stripe-webhook.mjs)):
     - `checkout.session.completed`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
     - `invoice.payment_failed`
     - `invoice.payment_succeeded`
5. Reveal the **Signing secret** (`whsec_...`) → `STRIPE_WEBHOOK_SECRET`.
6. Enable the **Stripe Customer Portal** under **Settings → Billing → Customer portal** so `/api/create-portal` works for self-serve cancellations and card updates.

---

## Step 3: Provision NBA Data, Odds & Telemetry Keys

| Env Var | Provider / Purpose | Where to Get / Generate |
| --- | --- | --- |
| `BALLDONTLIE_API_KEY` | Commercial NBA box scores & schedules (falls back to ESPN public feed if unset) | [balldontlie.io](https://www.balldontlie.io) |
| `ODDS_API_KEY` | Live US sportsbook player prop lines for Tonight's Slate & `sync-odds` | [the-odds-api.com](https://the-odds-api.com) |
| `SYNC_SECRET` | Protects `POST /api/sync-daily`, `POST /api/sync-odds`, `POST /api/backfill-season`, and `GET /api/metrics` | Generate with `openssl rand -hex 32` |
| `SITE_URL` | Canonical origin for Stripe Checkout & Billing Portal redirects | `https://nba-hit-rate-tracker.netlify.app` |
| `ERROR_WEBHOOK_URL` | Optional Slack/Discord incoming webhook for function error alerts | Slack/Discord webhook URL |
| `PLAUSIBLE_DOMAIN` | Optional Plausible Analytics domain | e.g. `nba-hit-rate-tracker.netlify.app` |
| `GA_MEASUREMENT_ID` | Optional Google Analytics 4 measurement ID | e.g. `G-XXXXXXXXXX` |

---

## Step 4: Replace Placeholder Affiliate / CPA Tracking Links

[`netlify/functions/config.mjs`](../netlify/functions/config.mjs#L18-L23) currently falls back to un-tracked homepage URLs:

```js
affiliates: {
  draftkings: process.env.AFFILIATE_DK_URL || "https://sportsbook.draftkings.com/",
  fanduel: process.env.AFFILIATE_FD_URL || "https://sportsbook.fanduel.com/",
  prizepicks: process.env.AFFILIATE_PP_URL || "https://app.prizepicks.com/",
  underdog: process.env.AFFILIATE_UD_URL || "https://underdogfantasy.com/",
},
```

1. Obtain your approved CPA / RevShare affiliate tracking URLs from each operator's affiliate program (e.g., DraftKings, FanDuel, PrizePicks, Underdog).
2. Set all four environment variables in `.env` / Netlify:
   - `AFFILIATE_DK_URL`
   - `AFFILIATE_FD_URL`
   - `AFFILIATE_PP_URL`
   - `AFFILIATE_UD_URL`
3. *(Optional)* Update the fallback strings in [`netlify/functions/config.mjs`](../netlify/functions/config.mjs#L18-L23) if you want tracked links baked into source as well.

---

## Step 5: Sync Environment Variables to Netlify

1. Copy `.env.example` to `.env` (already gitignored) and fill in all values from Steps 1–4.
2. Install & authenticate Netlify CLI if not already present:
   ```bash
   npm install -g netlify-cli
   netlify login
   ```
3. Preview the sync without modifying Netlify:
   ```bash
   ./scripts/sync-netlify-env.sh --dry-run
   ```
4. Push all non-empty variables to Netlify site `e0807179-06aa-4526-974b-855f1ab6df92`:
   ```bash
   ./scripts/sync-netlify-env.sh
   ```
5. Trigger a fresh Netlify deploy so functions & edge/CDN caches pick up the new configuration:
   ```bash
   netlify deploy --prod --site e0807179-06aa-4526-974b-855f1ab6df92
   ```

---

## Step 6: Post-Deploy Verification

1. **Runtime config:**
   ```bash
   curl -sS https://nba-hit-rate-tracker.netlify.app/api/config | jq .
   ```
   Confirm `supabaseUrl` is populated, `stripeEnabled` is `true`, and `affiliates` contains your tracking links (not bare homepages).
2. **Initial data sync:**
   ```bash
   curl -sS -X POST https://nba-hit-rate-tracker.netlify.app/api/sync-daily \
     -H "x-sync-secret: $SYNC_SECRET" | jq .
   ```
   Confirm `ok: true` and `persisted: true`.
3. **Stripe Checkout & Webhook:**
   - Sign up a test user in the app, click **Upgrade to Pro ($1/mo)**, complete a test/live checkout, and verify `profiles.plan` updates to `pro` (or `sharp`) in Supabase and webhook delivery returns `200` in Stripe Dashboard.
4. **Automated unit tests:**
   ```bash
   npm test
   ```
