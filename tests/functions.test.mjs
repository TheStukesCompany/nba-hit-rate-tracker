import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRateLimit, resetRateLimits, enforceFreeTierPayload } from "../netlify/functions/lib/security.mjs";
import { processStripeEvent } from "../netlify/functions/stripe-webhook.mjs";
import configHandler from "../netlify/functions/config.mjs";
import backfillHandler from "../netlify/functions/backfill-season.mjs";
import { seasonStartYear } from "../netlify/functions/lib/providers.mjs";
import { normalizeAbbr, parseEspnRoster } from "../netlify/functions/rosters.mjs";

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
  assert.equal(json.proPrice, "$24/mo");
  assert.equal(json.pricing.proAnnual, "$149/season");
  assert.equal(json.pricing.sharpMonthly, "$49/mo");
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
