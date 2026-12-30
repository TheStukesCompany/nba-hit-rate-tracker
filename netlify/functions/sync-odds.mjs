import { createClient } from "@supabase/supabase-js";
import { fetchOddsApi } from "./lib/providers.mjs";
import { reportError } from "./lib/telemetry.mjs";

export const config = {
  schedule: "*/15 16-23,0-4 * * *",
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

  const oddsKey = process.env.ODDS_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!oddsKey) {
    return new Response(JSON.stringify({ ok: true, skipped: true, reason: "ODDS_API_KEY not configured" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const { slate, errors } = await fetchOddsApi(oddsKey);
    let persisted = false;

    if (supabaseUrl && supabaseServiceKey && slate.length) {
      const sb = createClient(supabaseUrl, supabaseServiceKey);
      const { error: slErr } = await sb.from("slate_props").upsert(
        slate.map((s) => ({
          game_date: s.gameDate, game: s.game, tip_off: s.tipOff,
          player: s.player, team: s.team, opponent: s.opponent, ha: s.ha,
          market: s.market, line: s.line, bookmaker: s.bookmaker,
          over_odds: s.overOdds, under_odds: s.underOdds,
          status: s.status, notes: s.notes, source: s.source, sport: s.sport || "nba",
        })),
        { onConflict: "game_date,player,market,bookmaker" }
      );
      if (slErr) throw new Error(`slate_props upsert: ${slErr.message}`);

      const { error: snapErr } = await sb.from("odds_snapshots").insert(
        slate.map((s) => ({
          game_date: s.gameDate, sport: s.sport || "nba",
          player: s.player, market: s.market, bookmaker: s.bookmaker,
          line: s.line, over_odds: s.overOdds, under_odds: s.underOdds,
        }))
      );
      if (snapErr) throw new Error(`odds_snapshots insert: ${snapErr.message}`);
      persisted = true;
    }

    return new Response(JSON.stringify({ ok: true, count: slate.length, persisted, errors }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    await reportError("sync-odds", err);
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
