# Ball Up Top — NBA Hit-Rate & Prop Research SaaS

**Ball Up Top** is a production-ready NBA player and team hit-rate research platform hosted on Netlify with automated daily NBA data syncing, Supabase Postgres & Auth, and Stripe Pro subscriptions.

> **Disclaimer:** Historical hit rates are research indicators calculated strictly from recorded game logs, not predictions or guarantees.

---

## Features

- **Tonight's Slate (Default View):** Live/scheduled matchups, sportsbook prop lines (when `ODDS_API_KEY` is configured), Over/Under filters, heatmapped **L5 / L10 / L20 / Season** hit rates (`hits/n (pct%)`), active streaks, opponent defensive rank badges, and availability flags (`questionable` / `doubtful` / `out`).
- **Player Profiles & Interactive Charts:** Click any player to view an interactive SVG bar chart with threshold line, Home vs Away splits, Head-to-Head vs opponent, and newest-first auditable game logs.
- **8 Player Markets:** Points, 3PM, Rebounds, Assists, plus combo markets **PRA, PR, PA, RA** (null-safe: combos require all component stats).
- **Team Scoring & Defense:** All 30 teams tracked at 110+, 115+, 120+, 125+ points, plus PPG, Opp PPG, and Defensive Rank.
- **Automated Daily Sync:** Netlify Scheduled Function (`0 11 * * *` UTC) pulls completed box scores via **BALLDONTLIE** (or **ESPN Public Feed** fallback) and prop lines via **The Odds API**, upserting into Supabase.
- **Freemium SaaS Architecture:** Free tier (Last 5 + core markets) and Pro tier (**$1/mo** via Stripe Checkout + Billing Portal + webhook) with Demo Pro preview when Stripe keys are not yet configured.

---

## Local Development

```bash
npm install
npm test
python3 -m http.server 8000
```

Open `http://localhost:8000`. Note: when running with plain `python3 -m http.server`, `/api/*` Netlify Functions are not active so the app falls back to the unverified seed snapshot + browser `localStorage` CSV import. To test Netlify Functions locally, run `npx netlify-cli dev`.

---

## Production Setup & Buyer Handover Checklist

### 1. Supabase (Database & Auth)
1. Create a Supabase project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run [`supabase/schema.sql`](supabase/schema.sql).
3. Copy `Project URL`, `anon public` key, and `service_role` key into Netlify Environment Variables:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`

### 2. Commercial NBA Data & Prop Lines
Set these in Netlify Environment Variables:
- `BALLDONTLIE_API_KEY` — Commercial NBA box scores & schedules ([balldontlie.io](https://www.balldontlie.io)).
- `ODDS_API_KEY` — Live US sportsbook player prop lines ([the-odds-api.com](https://the-odds-api.com)).
- `SYNC_SECRET` — Random secret string to authorize manual `POST /api/sync-daily` calls (`x-sync-secret` header).

*Note: If `BALLDONTLIE_API_KEY` is not set, `/api/data` and `sync-daily` automatically fall back to ESPN's public NBA scoreboard/boxscore feed.*

### 3. Stripe Subscriptions ($1/mo Pro)
1. Create a **Ball Up Top Pro** recurring product at **$1/month** in Stripe.
2. Add a Stripe Webhook pointing to `https://<your-domain>/api/stripe-webhook` listening for:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
3. Set in Netlify Environment Variables:
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`
   - `STRIPE_PRO_PRICE_ID`
   - `SITE_URL` (e.g. `https://nba-hit-rate-tracker.netlify.app`)

---

## Credits

Created by **Julius Stukes Jr**, on behalf of **Stukes Advisory Group, LLC** · [thestukescompany.com](https://thestukescompany.com)

---

## CSV Import Headers

- **Player games:** `player,team,date,opponent,ha,minutes,pts,fg3m,fg3a,reb,ast,dnp,notes,verified,source`
- **Team games:** `team,date,opponent,ha,pts,oppPts,verified,source`
