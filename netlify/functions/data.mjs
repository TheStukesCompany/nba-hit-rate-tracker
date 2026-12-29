import { createClient } from "@supabase/supabase-js";
import { fetchEspnFallback } from "./lib/providers.mjs";

function mapPlayerRow(r) {
  return {
    player: r.player, team: r.team, date: r.date, opponent: r.opponent || "",
    ha: r.ha || "", minutes: r.minutes != null ? Number(r.minutes) : null,
    pts: r.pts, fg3m: r.fg3m, fg3a: r.fg3a, reb: r.reb, ast: r.ast,
    dnp: Boolean(r.dnp), notes: r.notes || "", verified: Boolean(r.verified),
    source: r.source || "Database",
  };
}

function mapTeamRow(r) {
  return {
    team: r.team, date: r.date, opponent: r.opponent || "", ha: r.ha || "",
    pts: r.pts, oppPts: r.opp_pts, verified: Boolean(r.verified),
    source: r.source || "Database",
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

export default async () => {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  const stripeConfigured = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRO_PRICE_ID);

  if (supabaseUrl && supabaseKey) {
    try {
      const sb = createClient(supabaseUrl, supabaseKey);
      const [pgRes, tgRes, slRes, syncRes] = await Promise.all([
        sb.from("player_games").select("*").order("date", { ascending: false }).limit(2000),
        sb.from("team_games").select("*").order("date", { ascending: false }).limit(1000),
        sb.from("slate_props").select("*").order("game_date", { ascending: false }).limit(500),
        sb.from("sync_runs").select("*").order("ran_at", { ascending: false }).limit(1),
      ]);
      const latestSync = syncRes.data?.[0];
      if ((pgRes.data?.length || 0) > 0 || (tgRes.data?.length || 0) > 0) {
        return new Response(JSON.stringify({
          playerGames: (pgRes.data || []).map(mapPlayerRow),
          teamGames: (tgRes.data || []).map(mapTeamRow),
          slate: (slRes.data || []).map(mapSlateRow),
          meta: {
            lastUpdated: latestSync?.ran_at || new Date().toISOString(),
            provider: latestSync?.provider || "Supabase Postgres",
            isLive: true,
            supabaseConfigured: true,
            stripeConfigured,
          },
        }), {
          status: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=120" },
        });
      }
    } catch (err) {
      console.error("Supabase read error, falling back to live feed:", err.message);
    }
  }

  const espn = await fetchEspnFallback(4);
  return new Response(JSON.stringify({
    playerGames: espn.playerGames,
    teamGames: espn.teamGames,
    slate: espn.slate,
    meta: {
      lastUpdated: new Date().toISOString(),
      provider: espn.playerGames.length ? "ESPN Public Feed" : "Unavailable",
      isLive: espn.playerGames.length > 0,
      supabaseConfigured: Boolean(supabaseUrl && supabaseKey),
      stripeConfigured,
      errors: espn.errors,
    },
  }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
  });
};
