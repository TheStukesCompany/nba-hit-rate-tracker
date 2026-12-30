import { createClient } from "@supabase/supabase-js";
import { DECADE_SEASONS, fetchEspnFallback, inferSeasonFromDate } from "./lib/providers.mjs";
import { checkRateLimit, getClientIp, resolveUserTier, enforceFreeTierPayload } from "./lib/security.mjs";
import { reportError } from "./lib/telemetry.mjs";

function mapPlayerRow(r) {
  return {
    player: r.player, team: r.team, date: r.date, opponent: r.opponent || "",
    ha: r.ha || "", minutes: r.minutes != null ? Number(r.minutes) : null,
    pts: r.pts, fg3m: r.fg3m, fg3a: r.fg3a, reb: r.reb, ast: r.ast,
    stl: r.stl ?? null, blk: r.blk ?? null, tov: r.tov ?? null,
    dnp: Boolean(r.dnp), notes: r.notes || "", verified: Boolean(r.verified),
    source: r.source || "Database", season: r.season || inferSeasonFromDate(r.date),
  };
}

function mapTeamRow(r) {
  return {
    team: r.team, date: r.date, opponent: r.opponent || "", ha: r.ha || "",
    pts: r.pts, oppPts: r.opp_pts, verified: Boolean(r.verified),
    source: r.source || "Database", season: r.season || inferSeasonFromDate(r.date),
  };
}

function mapSlateRow(r) {
  return {
    gameDate: r.game_date, game: r.game, tipOff: r.tip_off || "",
    player: r.player, team: r.team, opponent: r.opponent || "", ha: r.ha || "",
    market: r.market || "pts", line: r.line != null ? Number(r.line) : null,
    bookmaker: r.bookmaker || "", overOdds: r.over_odds, underOdds: r.under_odds,
    status: r.status || "available", notes: r.notes || "", source: r.source || "",
  };
}

export default async (req) => {
  const ip = getClientIp(req);
  const rl = checkRateLimit(ip, { limit: 60, windowMs: 60000 });
  if (!rl.allowed) {
    return new Response(JSON.stringify({ error: "Rate limit exceeded. Please try again shortly." }), {
      status: 429,
      headers: {
        "Content-Type": "application/json",
        "Retry-After": String(rl.retryAfter),
      },
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRO_PRICE_ID);

  const reqUrl = req?.url ? new URL(req.url) : null;
  const requestedSeason = reqUrl?.searchParams.get("season") || "all";

  let tier = { userId: null, plan: "free", subscriptionStatus: "inactive" };
  let playerGames = [];
  let teamGames = [];
  let slate = [];
  let meta = {
    lastUpdated: new Date().toISOString(),
    provider: "Unavailable",
    isLive: false,
    supabaseConfigured: Boolean(supabaseUrl && supabaseKey),
    stripeConfigured,
    tier: "free",
    truncated: false,
    season: requestedSeason,
    availableSeasons: DECADE_SEASONS,
    errors: [],
  };

  if (supabaseUrl && supabaseKey) {
    try {
      const sb = createClient(supabaseUrl, supabaseKey);
      tier = await resolveUserTier(req, sb);

      let pgQuery = sb.from("player_games").select("*").order("date", { ascending: false }).limit(2000);
      let tgQuery = sb.from("team_games").select("*").order("date", { ascending: false }).limit(1000);
      if (requestedSeason && requestedSeason !== "all") {
        pgQuery = pgQuery.eq("season", requestedSeason);
        tgQuery = tgQuery.eq("season", requestedSeason);
      }

      const [pgRes, tgRes, slRes, syncRes] = await Promise.all([
        pgQuery,
        tgQuery,
        sb.from("slate_props").select("*").order("game_date", { ascending: false }).limit(500),
        sb.from("sync_runs").select("*").order("ran_at", { ascending: false }).limit(1),
      ]);

      if (pgRes.error) await reportError("api/data:player_games", pgRes.error);
      if (tgRes.error) await reportError("api/data:team_games", tgRes.error);
      if (slRes.error) await reportError("api/data:slate_props", slRes.error);

      const latestSync = syncRes.data?.[0];
      if ((pgRes.data?.length || 0) > 0 || (tgRes.data?.length || 0) > 0) {
        playerGames = (pgRes.data || []).map(mapPlayerRow);
        teamGames = (tgRes.data || []).map(mapTeamRow);
        slate = (slRes.data || []).map(mapSlateRow);
        meta.lastUpdated = latestSync?.ran_at || new Date().toISOString();
        meta.provider = latestSync?.provider || "Supabase Postgres";
        meta.isLive = true;
      }
    } catch (err) {
      await reportError("api/data:supabase", err);
    }
  }

  if (!meta.isLive) {
    try {
      const espn = await fetchEspnFallback(10);
      playerGames = espn.playerGames;
      teamGames = espn.teamGames;
      slate = espn.slate;
      meta.provider = espn.playerGames.length ? "ESPN Public Feed" : "Unavailable";
      meta.isLive = espn.playerGames.length > 0;
      meta.errors = espn.errors;
    } catch (err) {
      await reportError("api/data:espn_fallback", err);
    }
  }

  meta.tier = tier.plan;
  if (tier.plan !== "pro") {
    const redacted = enforceFreeTierPayload({ playerGames, teamGames, slate });
    playerGames = redacted.playerGames;
    teamGames = redacted.teamGames;
    slate = redacted.slate;
    meta.truncated = redacted.truncated;
  }

  const cacheControl = tier.userId ? "private, no-store" : "public, max-age=120";
  return new Response(JSON.stringify({ playerGames, teamGames, slate, meta }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": cacheControl },
  });
};
