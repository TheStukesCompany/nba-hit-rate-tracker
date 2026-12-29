import { createClient } from "@supabase/supabase-js";
import { fetchBallDontLie, fetchOddsApi, fetchEspnFallback } from "./lib/providers.mjs";

export const config = {
  schedule: "0 11 * * *",
};

export default async (req) => {
  if (req && req.method === "POST") {
    const secret = process.env.SYNC_SECRET;
    if (secret && req.headers.get("x-sync-secret") !== secret) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
  }

  const bdlKey = process.env.BALLDONTLIE_API_KEY;
  const oddsKey = process.env.ODDS_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let playerGames = [];
  let teamGames = [];
  let slate = [];
  let provider = "ESPN Public Feed";
  const errors = [];

  if (bdlKey) {
    provider = "BALLDONTLIE";
    const bdl = await fetchBallDontLie(bdlKey, 14);
    playerGames = bdl.playerGames;
    teamGames = bdl.teamGames;
    errors.push(...bdl.errors);
  } else {
    const espn = await fetchEspnFallback(4);
    playerGames = espn.playerGames;
    teamGames = espn.teamGames;
    slate = espn.slate;
    errors.push(...espn.errors);
  }

  if (oddsKey) {
    const odds = await fetchOddsApi(oddsKey);
    if (odds.slate.length) {
      slate = odds.slate;
      provider = `${provider} + The Odds API`;
    }
    errors.push(...odds.errors);
  }

  let persisted = false;
  if (supabaseUrl && supabaseServiceKey) {
    const sb = createClient(supabaseUrl, supabaseServiceKey);
    if (playerGames.length) {
      await sb.from("player_games").upsert(
        playerGames.map((g) => ({
          player: g.player, team: g.team, date: g.date, opponent: g.opponent,
          ha: g.ha, minutes: g.minutes, pts: g.pts, fg3m: g.fg3m, fg3a: g.fg3a,
          reb: g.reb, ast: g.ast, dnp: g.dnp, notes: g.notes,
          verified: g.verified, source: g.source,
        })),
        { onConflict: "player,date" }
      );
    }
    if (teamGames.length) {
      await sb.from("team_games").upsert(
        teamGames.map((g) => ({
          team: g.team, date: g.date, opponent: g.opponent, ha: g.ha,
          pts: g.pts, opp_pts: g.oppPts, verified: g.verified, source: g.source,
        })),
        { onConflict: "team,date" }
      );
    }
    if (slate.length) {
      await sb.from("slate_props").upsert(
        slate.map((s) => ({
          game_date: s.gameDate, game: s.game, tip_off: s.tipOff,
          player: s.player, team: s.team, opponent: s.opponent, ha: s.ha,
          market: s.market, line: s.line, bookmaker: s.bookmaker,
          over_odds: s.overOdds, under_odds: s.underOdds,
          status: s.status, notes: s.notes, source: s.source,
        })),
        { onConflict: "game_date,player,market,bookmaker" }
      );
    }
    await sb.from("sync_runs").insert({
      provider,
      player_games_upserted: playerGames.length,
      team_games_upserted: teamGames.length,
      slate_props_upserted: slate.length,
      status: errors.length ? "partial" : "success",
      error_message: errors.join("; ") || null,
    });
    persisted = true;
  }

  return new Response(JSON.stringify({
    ok: true,
    provider,
    persisted,
    counts: { playerGames: playerGames.length, teamGames: teamGames.length, slate: slate.length },
    errors,
  }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
