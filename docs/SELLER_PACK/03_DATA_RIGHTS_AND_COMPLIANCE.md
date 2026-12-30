# 03 — Data Rights, Licensing & Compliance Checklist

This document covers commercial data rights for NBA statistics and sportsbook odds, affiliate/regulatory disclosures, and technical security controls implemented in **Ball Up Top**.

---

## 1. Third-Party Data Rights & API Licensing Checklist

### A. BALLDONTLIE (`api.balldontlie.io/v1`)
Used in `netlify/functions/lib/providers.mjs` (`fetchBallDontLie`, `fetchBallDontLieSeason`) and `nba_analytics_engine/app/bdl_client.py`:
- **Endpoints Called:** Strictly v1 endpoints (`/v1/stats`, `/v1/games`; and in `nba_analytics_engine`, `/v1/teams`, `/v1/players`, `/v1/players/active`).
- **Buyer Checklist:**
  - [ ] Confirm active commercial plan tier (ALL-STAR `$9.99/mo` or commercial tier as required by BALLDONTLIE Terms of Service for public-facing paid SaaS).
  - [ ] Provision a new `BALLDONTLIE_API_KEY` under the buyer's billing account and update Netlify Environment Variables.
  - [ ] Verify rate-limit headroom during `backfill-season.mjs` runs (paginates up to 10 pages at `per_page=100`).

### B. The Odds API (`api.the-odds-api.com/v4/sports/basketball_nba`)
Used in `netlify/functions/lib/providers.mjs` (`fetchOddsApi`) and scheduled via `netlify/functions/sync-odds.mjs`:
- **Regions & Markets Queried:** `regions=us,us_dfs`; markets: `player_points`, `player_rebounds`, `player_assists`, `player_threes`, `player_steals`, `player_blocks`, `player_blocks_steals`, `player_turnovers`, `player_double_double`, `player_triple_double`, `player_points_rebounds_assists`, `player_points_rebounds`, `player_points_assists`, `player_rebounds_assists`.
- **Polling Cadence:** Every 15 minutes during `16:00–04:59 UTC` (`*/15 16-23,0-4 * * *`), capped at 12 events per run.
- **Buyer Checklist:**
  - [ ] Provision buyer's own `ODDS_API_KEY` and select a credit tier matching the 15-minute polling schedule (~12 event-odds calls per run).
  - [ ] Confirm commercial display/redistribution compliance under The Odds API's Terms of Service.
  - [ ] Note: `odds_snapshots` table in `supabase/schema.sql` stores historical line movement; ensure retention aligns with API terms.

### C. ESPN Public Feed Fallback (`site.api.espn.com`)
- Used automatically in `netlify/functions/data.mjs`, `sync-daily.mjs`, `backfill-season.mjs`, and `rosters.mjs` when `BALLDONTLIE_API_KEY` is not configured.
- **Buyer Action:** Treat ESPN Public Feed strictly as a development/resilience fallback. Keep `BALLDONTLIE_API_KEY` configured in production for commercial SLA and clean data provenance.

---

## 2. Regulatory, Legal & Responsible Gambling Compliance

Ball Up Top is architected as a **historical statistics & research tool**, not a sportsbook, handicapper, or financial/betting advisor:

- **Research Disclaimer (`index.html`, `js/app.js`):** Displayed prominently in the site header and footer modal: *"Historical hit rates measure past game logs and are not predictions or guarantees. Verify injury & active status close to tip-off."*
- **Responsible Gambling (`js/app.js` `LEGAL_COPY.responsible`):** Footer modal includes **1-800-GAMBLER** and link to [ncpgambling.org](https://www.ncpgambling.org).
- **Privacy Policy & Terms of Service (`js/app.js` `LEGAL_COPY`):**
  - [ ] **Buyer Action:** Update `LEGAL_COPY.privacy` and `LEGAL_COPY.terms` in `js/app.js` (and footer copyright in `index.html`) to reflect the buyer's legal entity name, contact email, and jurisdiction.
  - [ ] **Affiliate Disclosure (FTC):** Add/verify clear affiliate disclosure copy near DraftKings, FanDuel, PrizePicks, and Underdog outbound links once live CPA tracking URLs are configured.
  - [ ] **Geo-Compliance:** Because Ball Up Top does not accept wagers, it is generally accessible nationwide; however, affiliate partners (DraftKings/FanDuel) enforce state-level geo-gating on their own landing pages.

---

## 3. Security & Data-Protection Controls (Verified in Code)

| Control | Implementation Location | Behavior |
| :--- | :--- | :--- |
| **API Rate Limiting** | `netlify/functions/lib/security.mjs` (`checkRateLimit`) | 60 requests / 60 seconds per client IP on `/api/data`, returning HTTP `429` + `Retry-After`. |
| **Server-Side Tier Gating** | `netlify/functions/lib/security.mjs` (`resolveUserTier`, `enforceFreeTierPayload`) | Validates Supabase JWT Bearer token; free tier is truncated server-side to 5 games/player and 15 non-combo slate props. |
| **Row Level Security (RLS)** | `supabase/schema.sql` | Public read on sports tables (`player_games`, `team_games`, `slate_props`, `sync_runs`); user-scoped `auth.uid()` read/write on `profiles` and `favorites`. |
| **Admin / Cron Auth** | `sync-daily.mjs`, `sync-odds.mjs`, `backfill-season.mjs` | Manual `POST` triggers require `x-sync-secret` header matching `SYNC_SECRET`. |
| **Stripe Webhook Verification** | `netlify/functions/stripe-webhook.mjs` | Verifies `stripe-signature` via `stripe.webhooks.constructEvent`; returns HTTP `500` on DB failure so Stripe retries safely. |
| **HTTP Security Headers** | `netlify.toml` | Enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`. |
