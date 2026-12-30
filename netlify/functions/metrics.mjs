import { createClient } from "@supabase/supabase-js";
import { reportError } from "./lib/telemetry.mjs";

const PLAN_PRICES_MONTHLY = {
  free: 0,
  pro: 1,
  sharp: 2,
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Compute SaaS due-diligence KPIs from profiles and kpi_events rows.
 */
export function computeMetrics({
  profiles = [],
  kpiEvents = [],
  marketingSpend = 0,
  now = new Date(),
} = {}) {
  const eventCounts = {};
  for (const ev of kpiEvents) {
    const name = ev?.event_name;
    if (name) eventCounts[name] = (eventCounts[name] || 0) + 1;
  }

  const signups = profiles.length > 0 ? profiles.length : (eventCounts.signup || 0);

  let activePro = 0;
  let activeSharp = 0;
  let trialingUsers = 0;
  let canceledUsers = 0;

  for (const p of profiles) {
    const status = String(p?.subscription_status || "").toLowerCase();
    const plan = String(p?.plan || "free").toLowerCase();
    if (status === "active") {
      if (plan === "sharp") activeSharp += 1;
      else if (plan === "pro") activePro += 1;
    } else if (status === "trialing") {
      trialingUsers += 1;
    } else if (status === "canceled") {
      canceledUsers += 1;
    }
  }

  const paidUsers = activePro + activeSharp;
  const trialStartedEvents = eventCounts.trial_started || 0;
  const trialPool = Math.max(trialStartedEvents, paidUsers + trialingUsers + canceledUsers);
  const trialToPaidConversionPct = trialPool > 0
    ? round2((paidUsers / trialPool) * 100)
    : 0;

  const startingSubscribers = paidUsers + canceledUsers;
  const monthlyChurnPct = startingSubscribers > 0
    ? round2((canceledUsers / startingSubscribers) * 100)
    : 0;

  const mrr = round2(activePro * PLAN_PRICES_MONTHLY.pro + activeSharp * PLAN_PRICES_MONTHLY.sharp);
  const arr = round2(mrr * 12);

  const arpu = paidUsers > 0 ? mrr / paidUsers : 0;
  const churnRate = monthlyChurnPct / 100;
  const ltv = paidUsers === 0
    ? 0
    : churnRate > 0
      ? round2(arpu / churnRate)
      : round2(arpu * 12);

  const spend = Number(marketingSpend) || 0;
  const cac = paidUsers > 0 ? round2(spend / paidUsers) : 0;
  const ltvToCacRatio = cac > 0 ? round2(ltv / cac) : null;

  return {
    generatedAt: now.toISOString(),
    signups,
    paidUsers,
    activePro,
    activeSharp,
    trialingUsers,
    canceledUsers,
    trialToPaidConversionPct,
    monthlyChurnPct,
    mrr,
    arr,
    arpu: round2(arpu),
    cac,
    ltv,
    ltvToCacRatio,
    ltvAssumedMonthsWhenZeroChurn: churnRate === 0 && paidUsers > 0 ? 12 : null,
    funnel: {
      signups,
      pricingOpened: eventCounts.pricing_opened || 0,
      checkoutStarted: eventCounts.checkout_started || 0,
      trialStarted: trialStartedEvents,
      affiliateClicks: eventCounts.affiliate_click || 0,
    },
  };
}

function csvEscape(val) {
  const s = val == null ? "" : String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function metricsToCsv(metrics) {
  const rows = [
    ["metric", "value", "unit"],
    ["generated_at", metrics.generatedAt, "iso8601"],
    ["signups", metrics.signups, "users"],
    ["paid_users", metrics.paidUsers, "users"],
    ["active_pro_users", metrics.activePro, "users"],
    ["active_sharp_users", metrics.activeSharp, "users"],
    ["trialing_users", metrics.trialingUsers, "users"],
    ["canceled_users", metrics.canceledUsers, "users"],
    ["trial_to_paid_conversion_pct", metrics.trialToPaidConversionPct, "percent"],
    ["monthly_churn_pct", metrics.monthlyChurnPct, "percent"],
    ["mrr", metrics.mrr, "USD"],
    ["arr", metrics.arr, "USD"],
    ["arpu", metrics.arpu, "USD"],
    ["cac", metrics.cac, "USD"],
    ["ltv", metrics.ltv, "USD"],
    ["ltv_to_cac_ratio", metrics.ltvToCacRatio ?? "", "ratio"],
    ["funnel_pricing_opened", metrics.funnel?.pricingOpened ?? 0, "events"],
    ["funnel_checkout_started", metrics.funnel?.checkoutStarted ?? 0, "events"],
    ["funnel_trial_started", metrics.funnel?.trialStarted ?? 0, "events"],
    ["funnel_affiliate_clicks", metrics.funnel?.affiliateClicks ?? 0, "events"],
  ];
  return rows.map((r) => r.map(csvEscape).join(",")).join("\n");
}

function extractSyncSecret(req) {
  const headerSecret = req?.headers?.get("x-sync-secret");
  if (headerSecret) return headerSecret.trim();
  const auth = req?.headers?.get("authorization") || req?.headers?.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return "";
}

export default async (req, context = {}) => {
  if (req && req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const secret = process.env.SYNC_SECRET;
  if (!secret) {
    return new Response(JSON.stringify({ error: "SYNC_SECRET is not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (extractSyncSecret(req) !== secret) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const url = new URL(req.url, "http://localhost");
  const format = (url.searchParams.get("format") || "json").toLowerCase();
  const spendParam = url.searchParams.get("spend");
  const marketingSpend = spendParam != null
    ? Number(spendParam)
    : Number(process.env.MARKETING_SPEND_MONTHLY || 0);

  let sb = context.supabaseClient;
  if (!sb) {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(JSON.stringify({ error: "Supabase is not configured" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    sb = createClient(supabaseUrl, supabaseServiceKey);
  }

  try {
    const [profRes, evRes] = await Promise.all([
      sb.from("profiles").select("id, plan, subscription_status"),
      sb.from("kpi_events").select("event_name, created_at"),
    ]);

    if (profRes.error) throw profRes.error;
    if (evRes.error) throw evRes.error;

    const metrics = computeMetrics({
      profiles: profRes.data || [],
      kpiEvents: evRes.data || [],
      marketingSpend,
    });

    if (format === "csv") {
      return new Response(metricsToCsv(metrics), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="ball-up-top-metrics.csv"',
          "Cache-Control": "no-store",
        },
      });
    }

    return new Response(JSON.stringify(metrics), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    await reportError("metrics:query", err);
    return new Response(JSON.stringify({ error: err.message || "Failed to compute metrics" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
