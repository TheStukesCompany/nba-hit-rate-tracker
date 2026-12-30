import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRateLimit, resetRateLimits, enforceFreeTierPayload } from "../netlify/functions/lib/security.mjs";
import { processStripeEvent } from "../netlify/functions/stripe-webhook.mjs";
import configHandler from "../netlify/functions/config.mjs";
import backfillHandler from "../netlify/functions/backfill-season.mjs";
import { seasonStartYear } from "../netlify/functions/lib/providers.mjs";
import { normalizeAbbr, parseEspnRoster } from "../netlify/functions/rosters.mjs";
import metricsHandler, { computeMetrics, metricsToCsv } from "../netlify/functions/metrics.mjs";

test("checkRateLimit allows up to limit then blocks with retryAfter", () => {
  resetRateLimits();
  const now = 1000000;
  for (let i = 0; i < 3; i++) {
    const res = checkRateLimit("1.2.3.4", { limit: 3, windowMs: 60000, now });
    assert.equal(res.allowed, true);
  }
  const blocked = checkRateLimit("1.2.3.4", { limit: 3, windowMs: 60000, now: now + 5000 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfter >= 50);
});

test("enforceFreeTierPayload caps player games to 5 and strips combo slate props", () => {
  const playerGames = Array.from({ length: 8 }, (_, i) => ({
    player: "Nikola Jokic",
    date: `2026-12-0${i + 1}`,
    pts: 25,
  }));
  const slate = [
    { player: "Nikola Jokic", market: "pts", line: 24.5 },
    { player: "Nikola Jokic", market: "pra", line: 44.5 },
    { player: "Jayson Tatum", market: "pr", line: 34.5 },
    { player: "Trae Young", market: "ast", line: 9.5 },
  ];

  const redacted = enforceFreeTierPayload({ playerGames, teamGames: [], slate });
  assert.equal(redacted.truncated, true);
  assert.equal(redacted.playerGames.length, 5);
  assert.equal(redacted.playerGames[0].date, "2026-12-08");
  assert.deepEqual(redacted.slate.map((s) => s.market), ["pts", "ast"]);
});

test("processStripeEvent returns error when Supabase write fails so Stripe retries", async () => {
  const failingSb = {
    from: () => ({
      update: () => ({
        eq: async () => ({ error: { message: "DB connection timeout" } }),
      }),
    }),
  };
  const res = await processStripeEvent({
    type: "checkout.session.completed",
    data: { object: { client_reference_id: "user-123", customer: "cus_1", subscription: "sub_1" } },
  }, failingSb);
  assert.equal(res.ok, false);
  assert.equal(res.error.message, "DB connection timeout");
});

test("processStripeEvent handles invoice.payment_failed and invoice.payment_succeeded", async () => {
  const updates = [];
  const mockSb = {
    from: (table) => ({
      update: (payload) => ({
        eq: async (col, val) => {
          updates.push({ table, payload, col, val });
          return { error: null };
        },
      }),
    }),
  };

  const failRes = await processStripeEvent({
    type: "invoice.payment_failed",
    data: { object: { customer: "cus_99" } },
  }, mockSb);
  assert.equal(failRes.ok, true);
  assert.equal(updates[0].payload.subscription_status, "past_due");
  assert.equal(updates[0].val, "cus_99");

  const okRes = await processStripeEvent({
    type: "invoice.payment_succeeded",
    data: { object: { customer: "cus_99", subscription: "sub_99" } },
  }, mockSb);
  assert.equal(okRes.ok, true);
  assert.equal(updates[1].payload.plan, "pro");
  assert.equal(updates[1].payload.subscription_status, "active");
});

test("config handler returns Ball Up Top runtime config", async () => {
  const res = await configHandler();
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.brand, "Ball Up Top");
  assert.equal(json.proPrice, "$1/mo");
  assert.equal(json.pricing.proAnnual, "$10/season");
  assert.equal(json.pricing.sharpMonthly, "$2/mo");
  assert.equal(json.pricing.trialDays, 7);
  assert.ok(json.affiliates.draftkings);
  assert.ok("plausibleDomain" in json);
  assert.ok("gaMeasurementId" in json);
});

test("seasonStartYear and backfill-season validation", async () => {
  assert.equal(seasonStartYear("2023-24"), 2023);
  assert.equal(seasonStartYear("bad"), null);

  const req = new Request("http://localhost/api/backfill-season", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ season: "1995-96" }),
  });
  const res = await backfillHandler(req);
  assert.equal(res.status, 400);
});

test("normalizeAbbr and parseEspnRoster handle flat NBA athlete arrays", () => {
  assert.equal(normalizeAbbr("gs"), "GSW");
  assert.equal(normalizeAbbr("NY"), "NYK");
  assert.equal(normalizeAbbr("utah"), "UTA");
  assert.equal(normalizeAbbr("wsh"), "WAS");
  assert.equal(normalizeAbbr("BOS"), "BOS");

  const flat = parseEspnRoster({
    athletes: [
      { displayName: "Jayson Tatum", jersey: "0", position: { abbreviation: "PF" }, displayHeight: "6' 8\"", displayWeight: "210 lbs", experience: { years: 7 } },
      { displayName: "Jaylen Brown", jersey: "7", position: { abbreviation: "SG" } },
    ],
  });
  assert.equal(flat.length, 2);
  assert.equal(flat[0].name, "Jayson Tatum");
  assert.equal(flat[0].pos, "PF");

  const grouped = parseEspnRoster({
    athletes: [{ items: [{ displayName: "Stephen Curry", jersey: "30", position: { abbreviation: "PG" } }] }],
  });
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].name, "Stephen Curry");
});

test("computeMetrics calculates SaaS KPIs (signups, conversion, churn, MRR, ARR, CAC/LTV)", () => {
  const profiles = [
    { id: "u1", plan: "pro", subscription_status: "active" },
    { id: "u2", plan: "pro", subscription_status: "active" },
    { id: "u3", plan: "sharp", subscription_status: "active" },
    { id: "u4", plan: "pro", subscription_status: "canceled" },
    { id: "u5", plan: "free", subscription_status: "trialing" },
    { id: "u6", plan: "free", subscription_status: "inactive" },
  ];
  const kpiEvents = [
    { event_name: "signup" },
    { event_name: "pricing_opened" },
    { event_name: "checkout_started" },
    { event_name: "trial_started" },
    { event_name: "trial_started" },
    { event_name: "trial_started" },
    { event_name: "trial_started" },
    { event_name: "trial_started" },
    { event_name: "affiliate_click" },
    { event_name: "affiliate_click" },
  ];

  const m = computeMetrics({
    profiles,
    kpiEvents,
    marketingSpend: 30,
    now: new Date("2026-12-30T00:00:00.000Z"),
  });

  assert.equal(m.signups, 6);
  assert.equal(m.paidUsers, 3);
  assert.equal(m.activePro, 2);
  assert.equal(m.activeSharp, 1);
  assert.equal(m.trialingUsers, 1);
  assert.equal(m.canceledUsers, 1);
  // 3 paid out of 5 trial_started events = 60%
  assert.equal(m.trialToPaidConversionPct, 60);
  // 1 canceled out of (3 active + 1 canceled) = 25%
  assert.equal(m.monthlyChurnPct, 25);
  // 2 * $1 + 1 * $2 = $4 MRR, $48 ARR
  assert.equal(m.mrr, 4);
  assert.equal(m.arr, 48);
  // ARPU = 4 / 3 = 1.33, LTV = (4/3) / 0.25 = 5.33, CAC = 30 / 3 = 10
  assert.equal(m.arpu, 1.33);
  assert.equal(m.ltv, 5.33);
  assert.equal(m.cac, 10);
  assert.equal(m.ltvToCacRatio, 0.53);
  assert.equal(m.funnel.affiliateClicks, 2);
  assert.equal(m.funnel.checkoutStarted, 1);
});

test("computeMetrics handles empty state and zero-churn LTV without divide-by-zero", () => {
  const empty = computeMetrics({ profiles: [], kpiEvents: [], marketingSpend: 100 });
  assert.equal(empty.signups, 0);
  assert.equal(empty.mrr, 0);
  assert.equal(empty.arr, 0);
  assert.equal(empty.trialToPaidConversionPct, 0);
  assert.equal(empty.monthlyChurnPct, 0);
  assert.equal(empty.cac, 0);
  assert.equal(empty.ltv, 0);

  const zeroChurn = computeMetrics({
    profiles: [{ id: "u1", plan: "sharp", subscription_status: "active" }],
    kpiEvents: [],
    marketingSpend: 0,
  });
  assert.equal(zeroChurn.monthlyChurnPct, 0);
  assert.equal(zeroChurn.mrr, 2);
  assert.equal(zeroChurn.ltv, 24);
  assert.equal(zeroChurn.ltvAssumedMonthsWhenZeroChurn, 12);
});

test("metricsHandler enforces SYNC_SECRET and supports JSON and ?format=csv", async () => {
  const prevSecret = process.env.SYNC_SECRET;
  try {
    process.env.SYNC_SECRET = "test-sync-secret";

    const postRes = await metricsHandler(new Request("http://localhost/api/metrics", { method: "POST" }));
    assert.equal(postRes.status, 405);

    const unauthRes = await metricsHandler(new Request("http://localhost/api/metrics", { method: "GET" }));
    assert.equal(unauthRes.status, 401);

    const mockSb = {
      from: (table) => ({
        select: async () => {
          if (table === "profiles") {
            return {
              data: [
                { id: "1", plan: "pro", subscription_status: "active" },
                { id: "2", plan: "sharp", subscription_status: "active" },
              ],
              error: null,
            };
          }
          return {
            data: [
              { event_name: "signup", created_at: "2026-12-30T00:00:00Z" },
              { event_name: "affiliate_click", created_at: "2026-12-30T00:01:00Z" },
            ],
            error: null,
          };
        },
      }),
    };

    const jsonRes = await metricsHandler(
      new Request("http://localhost/api/metrics?spend=10", {
        method: "GET",
        headers: { "x-sync-secret": "test-sync-secret" },
      }),
      { supabaseClient: mockSb }
    );
    assert.equal(jsonRes.status, 200);
    const json = await jsonRes.json();
    assert.equal(json.signups, 2);
    assert.equal(json.mrr, 3);
    assert.equal(json.arr, 36);
    assert.equal(json.cac, 5);

    const csvRes = await metricsHandler(
      new Request("http://localhost/api/metrics?format=csv", {
        method: "GET",
        headers: { Authorization: "Bearer test-sync-secret" },
      }),
      { supabaseClient: mockSb }
    );
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.headers.get("content-type").includes("text/csv"));
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("metric,value,unit"));
    assert.ok(csvText.includes("mrr,3,USD"));
    assert.ok(csvText.includes("arr,36,USD"));
    assert.ok(csvText.includes("funnel_affiliate_clicks,1,events"));
  } finally {
    if (prevSecret === undefined) delete process.env.SYNC_SECRET;
    else process.env.SYNC_SECRET = prevSecret;
  }
});
