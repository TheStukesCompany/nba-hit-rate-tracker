import { createClient } from "@supabase/supabase-js";
import { DECADE_SEASONS, fetchBallDontLieSeason, fetchEspnSeasonSample } from "./lib/providers.mjs";
import { reportError } from "./lib/telemetry.mjs";

export default async (req) => {
  if (req && req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  const secret = process.env.SYNC_SECRET;
  if (secret && req?.headers?.get("x-sync-secret") !== secret) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const body = await req.json().catch(() => ({}));
  const season = String(body.season || "").trim();
  if (!DECADE_SEASONS.includes(season)) {
    return new Response(JSON.stringify({
      error: `Invalid season "${season}". Allowed: ${DECADE_SEASONS.join(", ")}`,
    }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const bdlKey = process.env.BALLDONTLIE_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    const result = bdlKey
      ? await fetchBallDontLieSeason(bdlKey, season, 10)
      : await fetchEspnSeasonSample(season);
    const provider = bdlKey ? "BALLDONTLIE (Historical)" : "ESPN Public Feed (Historical)";

    let persisted = false;
    if (supabaseUrl && supabaseServiceKey) {
      const sb = createClient(supabaseUrl, supabaseServiceKey);
      if (result.playerGames.length) {
        const { error } = await sb.from("player_games").upsert(
          result.playerGames.map((g) => ({
            player: g.player, team: g.team, date: g.date, opponent: g.opponent,
            ha: g.ha, minutes: g.minutes, pts: g.pts, fg3m: g.fg3m, fg3a: g.fg3a,
            reb: g.reb, ast: g.ast, stl: g.stl ?? null, blk: g.blk ?? null, tov: g.tov ?? null, dnp: g.dnp, notes: g.notes,
            verified: g.verified, source: g.source, season: g.season || season,
          })),
          { onConflict: "player,date" }
        );
        if (error) throw new Error(`player_games upsert: ${error.message}`);
      }
      if (result.teamGames.length) {
        const { error } = await sb.from("team_games").upsert(
          result.teamGames.map((g) => ({
            team: g.team, date: g.date, opponent: g.opponent, ha: g.ha,
            pts: g.pts, opp_pts: g.oppPts, verified: g.verified,
            source: g.source, season: g.season || season,
          })),
          { onConflict: "team,date" }
        );
        if (error) throw new Error(`team_games upsert: ${error.message}`);
      }
      persisted = true;
    }

    return new Response(JSON.stringify({
      ok: true,
      season,
      provider,
      persisted,
      counts: { playerGames: result.playerGames.length, teamGames: result.teamGames.length },
      playerGames: result.playerGames,
      teamGames: result.teamGames,
      errors: result.errors,
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await reportError("backfill-season", err, { season });
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
