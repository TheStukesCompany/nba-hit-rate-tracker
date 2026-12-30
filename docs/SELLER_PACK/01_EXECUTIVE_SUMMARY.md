# 01 — Executive Summary: Ball Up Top

**Asset Name:** Ball Up Top — NBA Player & Team Hit-Rate & Prop Research SaaS  
**Seller / Creator:** Stukes Advisory Group, LLC ([thestukescompany.com](https://thestukescompany.com))  
**Repository:** `ball-up-top` (`package.json` v1.0.0)  
**Primary Stack:** Vanilla JS ES Modules (zero build step) · Netlify Functions · Supabase (Postgres + Auth + RLS) · Stripe Subscriptions  

---

## 1. Product Overview

**Ball Up Top** is a production-ready NBA player and team hit-rate research platform designed for sports bettors, DFS players, and prop researchers. It transforms auditable, game-by-game box scores into instant hit-rate percentages (`hits/n (pct%)`), active streaks, opponent defensive rank badges, and interactive threshold charts.

### Core Features Implemented in Codebase
- **Tonight's Slate & Prop Lines (`js/app.js`, `netlify/functions/sync-odds.mjs`):** Live/scheduled matchups paired with US sportsbook & DFS prop lines (`The Odds API`, `regions=us,us_dfs`), Over/Under filters, heatmapped **L5 / L10 / L20 / Season** hit rates, active streaks, and injury/availability flags (`available`, `probable`, `questionable`, `doubtful`, `out`).
- **8+ Player Markets & Combo Props (`js/engine.js`, `netlify/functions/lib/providers.mjs`):** Points (`pts`), 3PM (`fg3m`), Rebounds (`reb`), Assists (`ast`), Steals (`stl`), Blocks (`blk`), Turnovers (`tov`), plus null-safe combo & milestone markets (**PRA, PR, PA, RA, S+B, DD, TD**).
- **Interactive Player Profiles & Charts (`js/charts.js`, `js/sharecard.js`):** SVG bar charts with threshold lines, Home vs. Away splits, Head-to-Head (H2H) opponent splits, Teammate On/Off injury splits, newest-first auditable game logs, and 1-click branded PNG Share Cards.
- **Team Scoring & Defense (`js/teams.js`, `js/engine.js`):** All 30 NBA teams tracked at 110+, 115+, 120+, 125+ points, PPG, Opponent PPG, and Opponent Defensive Rank.
- **Automated Daily & Intraday Sync (`netlify/functions/sync-daily.mjs`, `sync-odds.mjs`):**
  - Daily box-score sync at `0 11 * * *` UTC via **BALLDONTLIE** (with automatic **ESPN Public Feed** fallback when `BALLDONTLIE_API_KEY` is unset).
  - Intraday prop-line & odds-snapshot sync every 15 minutes during slate windows (`*/15 16-23,0-4 * * *` UTC) via **The Odds API**.
- **Multi-Sport Ready UI & Schema (`index.html`, `supabase/schema.sql`):** UI sport selector and Postgres `sport` columns already scaffolded for WNBA, NFL, MLB, and NHL expansion.
- **Companion Python Analytics Engine (`nba_analytics_engine/`):** Self-contained FastAPI + SQLite + APScheduler postgame ingestion and 17-category leaderboard engine included in the repository.

---

## 2. Business Model & Monetization Architecture

Ball Up Top uses a **low-friction "tripwire" SaaS + high-margin Affiliate CPA** model:

| Tier | Price | Trial | Key Entitlements (`js/app.js`, `netlify/functions/lib/security.mjs`) |
| :--- | :--- | :--- | :--- |
| **Free** | `$0` | — | Last 5 games window, core markets (`pts`, `fg3m`, `reb`, `ast`), team scoring, CSV import, local watchlist (API payload capped to 5 games/player & 15 non-combo slate rows). |
| **Pro** | `$1/mo` or `$10/season` | 7 days | Full L5/L10/L20/Season windows, combo markets (PRA, PR, PA, RA, S+B, DD, TD), Teammate On/Off & H2H splits, cloud-synced watchlist, full slate. |
| **Sharp +EV** | `$2/mo` | 7 days | Everything in Pro + Real-time +EV & No-Vig Edge Scanner, multi-book line discrepancy alerts, correlated SGP & Pick'em Slip math, 1-click PNG Share Cards. |
| **Affiliate CPA** | Variable CPA | — | Outbound deep links to DraftKings, FanDuel, PrizePicks, and Underdog (`netlify/functions/config.mjs`). |

> **Note on Current Stage:** The codebase, database schema, Stripe Checkout/Webhook/Portal handlers, and 26 automated unit tests (`npm test`) are complete and verified. When Stripe environment variables are not yet populated, the frontend gracefully enters **Demo Pro / Sharp Preview** mode so buyers can evaluate gated features immediately.

---

## 3. What Transfers to the Buyer

1. **Full Source Code & IP:** Frontend (`index.html`, `styles.css`, `js/*`), Netlify serverless functions (`netlify/functions/*`), test suite (`tests/*`), and companion `nba_analytics_engine/`.
2. **Database & Auth Schema:** `supabase/schema.sql` (tables, indexes, `get_player_hit_rates` RPC, `handle_new_user` auth trigger, Row Level Security policies).
3. **Deployment & Automation Config:** `netlify.toml`, `.env.example`, scheduled cron jobs (`sync-daily.mjs`, `sync-odds.mjs`), and season backfill endpoint (`backfill-season.mjs`).
4. **Documentation & Handover Pack:** `README.md`, `CONTRACT.md`, and this complete `docs/SELLER_PACK/`.

---

## 4. Key Risks & Buyer Mitigations

| Area | Consideration | Mitigation |
| :--- | :--- | :--- |
| **Data Licensing** | Free/starter API tiers may restrict commercial redistribution. | Buyer provisions commercial `BALLDONTLIE_API_KEY` and `ODDS_API_KEY` under their own entity (see `03_DATA_RIGHTS_AND_COMPLIANCE.md`). |
| **Micro-Ticket Stripe Fees** | `$1/mo` incurs ~$0.33 Stripe fee (33%). | Encourage `$10/season` annual plan (5.9% fee), `$2/mo` Sharp +EV (18% fee), and affiliate CPA monetization (see `02_FINANCIALS_AND_UNIT_ECONOMICS.md`). |
| **Regulatory Positioning** | Sports betting adjacency requires clear non-advisory framing. | Research-only disclaimers, `1-800-GAMBLER` footer modal, and Terms/Privacy copy already built into `index.html` and `js/app.js`. |
