# 02 — Financials, Unit Economics & Valuation Multiples

This document details the pricing architecture, payment-processing unit economics, operating cost structure, expected valuation multiples, and step-by-step Stripe/analytics export procedures for buyer due diligence.

---

## 1. Pricing & Revenue Streams (Configured in Codebase)

Defined in `netlify/functions/config.mjs`, `netlify/functions/create-checkout.mjs`, and `js/app.js`:

1. **Pro Monthly (`STRIPE_PRO_PRICE_ID`):** `$1.00 / month` (7-day free trial)
2. **Pro Annual / Season (`STRIPE_PRO_ANNUAL_PRICE_ID`):** `$10.00 / season` (7-day free trial)
3. **Sharp +EV (`STRIPE_SHARP_PRICE_ID`):** `$2.00 / month` (7-day free trial)
4. **Sportsbook & DFS Affiliate Links (`config.mjs`):**
   - `AFFILIATE_DK_URL` (DraftKings)
   - `AFFILIATE_FD_URL` (FanDuel)
   - `AFFILIATE_PP_URL` (PrizePicks)
   - `AFFILIATE_UD_URL` (Underdog)

---

## 2. Unit Economics: $1 / $2 SaaS + Affiliate CPA

### A. Payment Processing Margin (Standard US Stripe: `2.9% + $0.30`)
Because `$1/mo` and `$2/mo` are micro-tickets, Stripe's `$0.30` fixed per-charge fee significantly impacts gross margin per plan:

| Plan | Gross Price | Stripe Fee (`2.9% + $0.30`) | Net Revenue | Net Margin (Post-Stripe) |
| :--- | :---: | :---: | :---: | :---: |
| **Pro Monthly** | `$1.00` | `$0.33` | **`$0.67 / mo`** | `67.0%` |
| **Sharp +EV Monthly** | `$2.00` | `$0.36` | **`$1.64 / mo`** | `82.0%` |
| **Pro Annual (Season)** | `$10.00` | `$0.59` | **`$9.41 / yr`** | `94.1%` |

### B. Illustrative LTV Sensitivity (Modeled Scenarios)
*Note: The figures below are financial modeling scenarios based on standard micro-SaaS churn bands, not historical recorded revenue.*

| Scenario | Plan Mix / ARPU (Net of Stripe) | Monthly Churn | Avg. Lifespan (`1 / churn`) | SaaS LTV |
| :--- | :--- | :---: | :---: | :---: |
| **Conservative** | 100% Pro Monthly (`$0.67` net) | `15%` | `6.7 mo` | **`$4.47`** |
| **Base Case** | 50% Pro / 50% Sharp (`$1.16` net) | `12%` | `8.3 mo` | **`$9.67`** |
| **Upside (Annual + Sharp)** | Blended `$1.45/mo` net | `8%` | `12.5 mo` | **`$18.13`** |

### C. Affiliate CPA Uplift (The Primary Profit Driver)
In sports prop research, `$1–$2/mo` acts as a **low-friction tripwire** that qualifies high-intent bettors and DFS players:
- **Industry Benchmark CPAs:** Regulated US sportsbooks (DraftKings, FanDuel) and DFS pick'em operators (PrizePicks, Underdog) typically pay **$50–$250+ CPA** per qualified First-Time Depositor (FTD), or **20%–35% RevShare** depending on state/partner agreement.
- **Combined Unit Economics Impact:** Even if only **5% of active subscribers** convert on a single `$100` affiliate CPA offer during the NBA season, that adds **`+$5.00` blended LTV per subscriber**—more than doubling the SaaS-only LTV of the `$1/mo` tier.

---

## 3. Infrastructure & Operating Cost Structure (Monthly Burn)

| Vendor / Service | Purpose | Starter / Low-Traffic | Growth / Production |
| :--- | :--- | :---: | :---: |
| **Netlify** | Static hosting + Serverless Functions + Cron | `$0/mo` (Starter) | `$19/mo` (Pro) |
| **Supabase** | Postgres DB + Auth + RLS | `$0/mo` (Free) | `$25/mo` (Pro) |
| **BALLDONTLIE** | NBA box scores & schedules (ALL-STAR tier) | `$0/mo` (ESPN fallback) or `$9.99/mo` | `$9.99–$39.99/mo` |
| **The Odds API** | Live `us,us_dfs` player prop lines | `$0/mo` (500 credits/mo) | `$30–$99/mo` |
| **Total Monthly OpEx** | | **`$0 – $10/mo`** | **`$84 – $183/mo`** |

With ~$84–$183/mo in fixed infrastructure costs, break-even is reached at roughly **75–160 blended subscribers** (or **1–2 affiliate FTD conversions/month**).

---

## 4. Expected ARR / EBITDA Valuation Multiples

Valuation depends on the asset's revenue maturity at the time of sale:

| Asset Stage | Typical Buyer Profile | Expected Valuation / Multiple |
| :--- | :--- | :--- |
| **Pre-Revenue / Turnkey Launch** | Indie hackers, micro-studios, sports creators | **Asset / IP Value (`$5k–$25k`)** based on code quality, test coverage, and ready-to-launch integrations |
| **Early Traction (`$1k–$10k MRR`)** | Micro-PE / Holdcos (Tiny, SureSwift, Calm Co.), Acquire.com / Flippa / Microns | **2.5x – 4.5x ARR** or **3.0x – 5.0x SDE/EBITDA** |
| **Scaled SaaS + Affiliate (`$10k+ MRR`)** | Sports betting media & DFS strategics (Better Collective, Gambling.com, Action Network, Underdog, PrizePicks) | **3.5x – 6.0x ARR** / **4.0x – 6.0x+ EBITDA** (higher if organic SEO + high-converting affiliate funnel is proven) |

---

## 5. Stripe & Analytics Export Instructions (Due Diligence)

Buyers and brokers will request raw, unedited exports to verify MRR, churn, and funnel conversion.

### A. Stripe Exports
1. **Subscriptions & MRR/Churn:**
   - Log into Stripe Dashboard → **Billing → Subscriptions** → click **Export** (All statuses: `active`, `trialing`, `past_due`, `canceled`).
   - Go to **Billing → Analytics** (or Stripe Sigma) to export **MRR**, **Subscriber Churn**, and **Trial-to-Paid Conversion Rate**.
2. **Gross & Net Revenue (Payouts & Fees):**
   - Go to **Payments → All transactions** → **Export** CSV (includes gross amount, Stripe fee, and net amount).
   - Go to **Balance → Payouts** → **Export** CSV to reconcile bank deposits.

### B. Analytics & Funnel KPI Exports
1. **Plausible (`PLAUSIBLE_DOMAIN`):**
   - Open Plausible Dashboard → select date range → click **Download CSV** (Visitors, Pageviews, Goal Conversions).
2. **Google Analytics 4 (`GA_MEASUREMENT_ID`):**
   - Open GA4 → **Reports → Acquisition / Engagement** → **Share this report → Download File (CSV)**.
3. **Built-in `/api/metrics` Endpoint (when deployed):**
   - Authenticated via `x-sync-secret` header (`SYNC_SECRET`):
     ```bash
     curl -H "x-sync-secret: $SYNC_SECRET" "https://<your-domain>/api/metrics?format=csv" -o metrics.csv
     ```

### C. Supabase Database Verification Queries
Run these read-only queries in **Supabase → SQL Editor** to produce an auditable snapshot for buyers:
```sql
-- Active subscriber breakdown by plan & status
select plan, subscription_status, count(*) as users
from public.profiles
group by plan, subscription_status
order by users desc;

-- Data pipeline reliability (last 30 sync runs)
select status, count(*) as runs, max(ran_at) as last_run
from public.sync_runs
group by status;
```
