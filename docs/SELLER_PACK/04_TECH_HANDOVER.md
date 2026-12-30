# 04 — Technical Handover & Production Cutover Runbook

This document expands the Production Setup & Buyer Handover Checklist from `README.md:32` into a complete technical reference for engineering handover.

---

## 1. Architecture & Repository Map

- **Zero-Build Frontend:**
  - `index.html`, `styles.css` — Responsive dark-mode UI, modals, legal footer, sport selector.
  - `js/app.js` — Application state, view routing, pricing/auth modals, event tracking.
  - `js/engine.js` — Pure statistical engine (`THRESHOLDS`, `hitRate`, `appearances`, `windowGames`, `consistency`, `opponentDefenseRanks`, `parseCSV`, +EV/no-vig/SGP math).
  - `js/data.js` — Unverified fallback seed snapshot (rebounds-only per `CONTRACT.md`).
  - `js/auth.js`, `js/charts.js`, `js/sharecard.js`, `js/teams.js`, `js/vendor/supabase.js`.
- **Serverless Backend (`netlify/functions/`, bundled with `esbuild` via `netlify.toml`):**
  - `GET /api/config` (`config.mjs`) — Public runtime config (Supabase URL/anon key, Stripe enabled flag, pricing display, affiliate URLs, Plausible/GA4 IDs).
  - `GET /api/data` (`data.mjs`) — Rate-limited (60/min/IP) data endpoint; queries Supabase (`player_games`, `team_games`, `slate_props`, `sync_runs`), falls back to ESPN, enforces free-tier payload limits.
  - `GET /api/rosters` (`rosters.mjs`) — Live NBA team rosters via ESPN API.
  - `POST /api/create-checkout` (`create-checkout.mjs`) — Creates Stripe Checkout subscription session (7-day trial) for `pro`, `pro_annual`, or `sharp`.
  - `POST /api/create-portal` (`create-portal.mjs`) — Creates Stripe Billing Portal session.
  - `POST /api/stripe-webhook` (`stripe-webhook.mjs`) — Syncs Stripe subscription lifecycle events to `public.profiles`.
  - `POST /api/sync-daily` (`sync-daily.mjs`) — Scheduled `0 11 * * *` UTC (or manual `x-sync-secret`); ingests box scores & prop lines.
  - `POST /api/sync-odds` (`sync-odds.mjs`) — Scheduled `*/15 16-23,0-4 * * *` UTC; upserts `slate_props` and appends `odds_snapshots`.
  - `POST /api/backfill-season` (`backfill-season.mjs`) — Protected by `x-sync-secret`; backfills `2026-27`, `2025-26`, `2024-25`, `2023-24`.
- **Database (`supabase/schema.sql`):**
  - Tables: `player_games`, `team_games`, `slate_props`, `sync_runs`, `profiles`, `players`, `odds_snapshots`, `favorites`.
  - RPC & Triggers: `get_player_hit_rates(p_season, p_sport, p_limit)`, `handle_new_user()` on `auth.users`.
- **Companion Python Engine (`nba_analytics_engine/`):**
  - Optional standalone FastAPI + SQLite + APScheduler service (`uvicorn app.main:app --reload --port 8080`).

---

## 2. Environment Variables Reference (`.env.example`)

Configure all variables in **Netlify → Site configuration → Environment variables**:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `SUPABASE_URL` | Yes | Supabase Project URL |
| `SUPABASE_ANON_KEY` | Yes | Supabase `anon public` key (exposed via `/api/config`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase `service_role` key (server-side functions only) |
| `BALLDONTLIE_API_KEY` | Recommended | Commercial NBA box-score API key (falls back to ESPN if unset) |
| `ODDS_API_KEY` | Recommended | The Odds API key for live `us,us_dfs` prop lines |
| `STRIPE_SECRET_KEY` | Yes (for billing) | Stripe secret key (`sk_live_...`) |
| `STRIPE_WEBHOOK_SECRET` | Yes (for billing) | Stripe webhook signing secret (`whsec_...`) |
| `STRIPE_PRO_PRICE_ID` | Yes (for billing) | Stripe Price ID for `$1/mo` Pro |
| `STRIPE_PRO_ANNUAL_PRICE_ID` | Optional | Stripe Price ID for `$10/season` Pro Annual (defaults to `STRIPE_PRO_PRICE_ID` if unset) |
| `STRIPE_SHARP_PRICE_ID` | Optional | Stripe Price ID for `$2/mo` Sharp +EV (defaults to `STRIPE_PRO_PRICE_ID` if unset) |
| `AFFILIATE_DK_URL` | Optional | DraftKings affiliate tracking URL |
| `AFFILIATE_FD_URL` | Optional | FanDuel affiliate tracking URL |
| `AFFILIATE_PP_URL` | Optional | PrizePicks affiliate tracking URL |
| `AFFILIATE_UD_URL` | Optional | Underdog affiliate tracking URL |
| `SYNC_SECRET` | Yes | Random secret string (`openssl rand -hex 32`) for `x-sync-secret` header |
| `SITE_URL` | Yes | Production URL (e.g., `https://your-domain.com`) for Stripe redirects |
| `ERROR_WEBHOOK_URL` | Optional | Slack/Discord/PagerDuty webhook URL for `lib/telemetry.mjs` error alerts |
| `PLAUSIBLE_DOMAIN` | Optional | Plausible Analytics domain |
| `GA_MEASUREMENT_ID` | Optional | Google Analytics 4 measurement ID (`G-...`) |

---

## 3. Step-by-Step Buyer Cutover Runbook

### Step 1: Local Verification
```bash
npm install
npm test          # Verifies 26/26 unit tests (engine + serverless functions)
npx netlify-cli dev
```

### Step 2: Provision Supabase
1. Create a new Supabase project.
2. Open **SQL Editor** and execute the entire contents of `supabase/schema.sql`.
3. Under **Authentication → URL Configuration**, set **Site URL** to your production domain and add redirect URLs.
4. Copy `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Netlify.

### Step 3: Provision Stripe Subscriptions
1. Create three recurring products/prices in Stripe:
   - **Ball Up Top Pro (Monthly):** `$1.00 / month` → `STRIPE_PRO_PRICE_ID`
   - **Ball Up Top Pro (Season):** `$10.00 / year` → `STRIPE_PRO_ANNUAL_PRICE_ID`
   - **Ball Up Top Sharp +EV:** `$2.00 / month` → `STRIPE_SHARP_PRICE_ID`
2. Enable **Stripe Customer Portal** (allow cancellations & payment method updates).
3. Create a Webhook endpoint pointing to `https://<your-domain>/api/stripe-webhook` subscribing to:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
   - `invoice.payment_succeeded`
4. Copy `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` to Netlify.

### Step 4: Trigger Initial Data Sync & Backfill
Once Netlify deploys with the environment variables set:
```bash
# 1. Run daily sync (box scores + tonight's slate/odds)
curl -X POST "https://<your-domain>/api/sync-daily" \
  -H "x-sync-secret: $SYNC_SECRET"

# 2. Optional: Backfill historical season data
curl -X POST "https://<your-domain>/api/backfill-season" \
  -H "x-sync-secret: $SYNC_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"season":"2025-26"}'
```

### Step 5: Post-Cutover Verification Checklist
- [ ] `GET /api/config` returns `stripeEnabled: true`, valid `supabaseUrl`, and live affiliate URLs.
- [ ] `GET /api/data` returns `meta.isLive: true` and `meta.supabaseConfigured: true`.
- [ ] `GET /api/rosters` returns NBA teams and player rosters.
- [ ] Test Signup → 7-day Trial Checkout → Webhook updates `public.profiles.plan` to `pro`/`sharp` → Billing Portal opens cleanly.
- [ ] Confirm `public.sync_runs` records `status = 'success'` after scheduled/manual sync.
