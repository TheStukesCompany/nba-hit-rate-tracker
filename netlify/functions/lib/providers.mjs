const BDL_BASE = "https://api.balldontlie.io/v1";
const ODDS_BASE = "https://api.the-odds-api.com/v4/sports/basketball_nba";
const ESPN_BASE = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba";

export const DECADE_SEASONS = ["2026-27", "2025-26", "2024-25", "2023-24"];

const ESPN_ABBR_MAP = { GS: "GSW", NO: "NOP", NY: "NYK", SA: "SAS", UTAH: "UTA", WSH: "WAS" };
const normAbbr = (a) => {
  const up = String(a || "").trim().toUpperCase();
  return ESPN_ABBR_MAP[up] || up;
};

export function seasonStartYear(seasonStr) {
  const m = /^(\d{4})-\d{2}$/.exec(String(seasonStr || "").trim());
  return m ? Number(m[1]) : null;
}

export function inferSeasonFromDate(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
  const [y, m] = dateStr.split("-").map(Number);
  const startYear = m >= 10 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

function isoDateOffset(daysOffset = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function espnDate(iso) {
  return iso.replaceAll("-", "");
}

function parseMinutes(val) {
  if (val == null || val === "" || val === "--") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (s.includes(":")) {
    const [m, sec] = s.split(":").map(Number);
    return Number.isFinite(m) && Number.isFinite(sec) ? Number((m + sec / 60).toFixed(1)) : null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseIntOrNull(val) {
  if (val == null || val === "" || val === "--") return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

function parseMadeAttempted(val) {
  if (!val || !String(val).includes("-")) return [null, null];
  const [m, a] = String(val).split("-").map((x) => Number.parseInt(x, 10));
  return [Number.isFinite(m) ? m : null, Number.isFinite(a) ? a : null];
}

export async function fetchBallDontLie(apiKey, daysBack = 14) {
  if (!apiKey) return { playerGames: [], teamGames: [], errors: ["BALLDONTLIE_API_KEY not set"] };
  const headers = { Authorization: apiKey };
  const start = isoDateOffset(-daysBack);
  const end = isoDateOffset(0);
  const playerGames = [];
  const teamGames = [];
  const errors = [];

  try {
    let cursor = null;
    for (let page = 0; page < 8; page++) {
      const url = new URL(`${BDL_BASE}/stats`);
      url.searchParams.set("start_date", start);
      url.searchParams.set("end_date", end);
      url.searchParams.set("per_page", "100");
      if (cursor) url.searchParams.set("cursor", String(cursor));

      const res = await fetch(url, { headers });
      if (!res.ok) {
        errors.push(`BALLDONTLIE stats HTTP ${res.status}`);
        break;
      }
      const json = await res.json();
      for (const row of json.data || []) {
        const g = row.game;
        const p = row.player;
        const t = row.team;
        if (!g || !p || !t || g.status !== "Final") continue;
        const date = String(g.date || "").slice(0, 10);
        const isHome = g.home_team_id === t.id;
        const oppTeam = isHome ? g.visitor_team?.abbreviation : g.home_team?.abbreviation;
        const min = parseMinutes(row.min);
        const dnp = min === null || min === 0;
        playerGames.push({
          player: `${p.first_name} ${p.last_name}`.trim(),
          team: t.abbreviation || "",
          date,
          opponent: oppTeam || "",
          ha: isHome ? "H" : "A",
          minutes: min,
          pts: dnp ? null : parseIntOrNull(row.pts),
          fg3m: dnp ? null : parseIntOrNull(row.fg3m),
          fg3a: dnp ? null : parseIntOrNull(row.fg3a),
          reb: dnp ? null : parseIntOrNull(row.reb),
          ast: dnp ? null : parseIntOrNull(row.ast),
          stl: dnp ? null : parseIntOrNull(row.stl),
          blk: dnp ? null : parseIntOrNull(row.blk),
          tov: dnp ? null : parseIntOrNull(row.turnover),
          dnp,
          notes: dnp ? "DNP" : "",
          verified: true,
          source: "BALLDONTLIE",
          season: inferSeasonFromDate(date),
        });
      }
      cursor = json.meta?.next_cursor;
      if (!cursor) break;
    }

    const gUrl = new URL(`${BDL_BASE}/games`);
    gUrl.searchParams.set("start_date", start);
    gUrl.searchParams.set("end_date", end);
    gUrl.searchParams.set("per_page", "100");
    const gRes = await fetch(gUrl, { headers });
    if (gRes.ok) {
      const gJson = await gRes.json();
      for (const g of gJson.data || []) {
        if (g.status !== "Final") continue;
        const date = String(g.date || "").slice(0, 10);
        const home = g.home_team?.abbreviation;
        const away = g.visitor_team?.abbreviation;
        if (home && Number.isFinite(g.home_team_score) && Number.isFinite(g.visitor_team_score)) {
          teamGames.push({
            team: home, date, opponent: away || "", ha: "H",
            pts: g.home_team_score, oppPts: g.visitor_team_score,
            verified: true, source: "BALLDONTLIE", season: inferSeasonFromDate(date),
          });
          teamGames.push({
            team: away || "", date, opponent: home, ha: "A",
            pts: g.visitor_team_score, oppPts: g.home_team_score,
            verified: true, source: "BALLDONTLIE", season: inferSeasonFromDate(date),
          });
        }
      }
    }
  } catch (err) {
    errors.push(`BALLDONTLIE error: ${err.message}`);
  }
  return { playerGames, teamGames, errors };
}

const ODDS_MARKET_MAP = {
  player_points: "pts",
  player_rebounds: "reb",
  player_assists: "ast",
  player_threes: "fg3m",
  player_steals: "stl",
  player_blocks: "blk",
  player_blocks_steals: "sb",
  player_turnovers: "tov",
  player_double_double: "dd",
  player_triple_double: "td",
  player_points_rebounds_assists: "pra",
  player_points_rebounds: "pr",
  player_points_assists: "pa",
  player_rebounds_assists: "ra",
};

export async function fetchOddsApi(apiKey) {
  if (!apiKey) return { slate: [], errors: ["ODDS_API_KEY not set"] };
  const slate = [];
  const errors = [];
  try {
    const evRes = await fetch(`${ODDS_BASE}/events?apiKey=${encodeURIComponent(apiKey)}`);
    if (!evRes.ok) return { slate, errors: [`Odds API events HTTP ${evRes.status}`] };
    const events = await evRes.json();
    const today = isoDateOffset(0);
    const markets = Object.keys(ODDS_MARKET_MAP).join(",");

    for (const ev of (events || []).slice(0, 12)) {
      const url = `${ODDS_BASE}/events/${ev.id}/odds?apiKey=${encodeURIComponent(apiKey)}&regions=us,us_dfs&markets=${markets}&oddsFormat=american`;
      const oRes = await fetch(url);
      if (!oRes.ok) continue;
      const oJson = await oRes.json();
      const bookmakers = oJson.bookmakers || [];
      if (!bookmakers.length) continue;
      const gameLabel = `${ev.away_team} @ ${ev.home_team}`;
      const tipOff = ev.commence_time || "";

      for (const book of bookmakers) {
        for (const m of book.markets || []) {
          const marketKey = ODDS_MARKET_MAP[m.key];
          if (!marketKey) continue;
          const byPlayer = new Map();
          for (const out of m.outcomes || []) {
            const player = out.description;
            if (!player) continue;
            const entry = byPlayer.get(player) || {
              gameDate: today, game: gameLabel, tipOff, player,
              team: "", opponent: "", ha: "", market: marketKey,
              line: out.point, bookmaker: book.title || book.key,
              overOdds: null, underOdds: null, status: "available",
              notes: "", source: "The Odds API", sport: "nba",
            };
            if (out.name === "Over") entry.overOdds = out.price;
            if (out.name === "Under") entry.underOdds = out.price;
            byPlayer.set(player, entry);
          }
          for (const entry of byPlayer.values()) slate.push(entry);
        }
      }
    }
  } catch (err) {
    errors.push(`Odds API error: ${err.message}`);
  }
  return { slate, errors };
}

export async function fetchEspnFallback(daysBack = 10) {
  const playerGames = [];
  const teamGames = [];
  const slate = [];
  const errors = [];

  try {
    const dates = [];
    for (let i = 0; i <= daysBack; i++) dates.push(isoDateOffset(-i));

    const scoreboards = await Promise.all(
      dates.map(async (iso) => {
        const res = await fetch(`${ESPN_BASE}/scoreboard?dates=${espnDate(iso)}`);
        if (!res.ok) return { iso, events: [] };
        const json = await res.json();
        return { iso, events: json.events || [] };
      })
    );

    const completedEvents = [];
    for (const { iso, events } of scoreboards) {
      for (const ev of events) {
        const comp = ev.competitions?.[0];
        if (!comp) continue;
        const completed = Boolean(comp.status?.type?.completed);
        const home = comp.competitors?.find((c) => c.homeAway === "home");
        const away = comp.competitors?.find((c) => c.homeAway === "away");
        if (!home || !away) continue;

        const homeAbbr = normAbbr(home.team?.abbreviation);
        const awayAbbr = normAbbr(away.team?.abbreviation);

        if (completed) {
          const homePts = parseIntOrNull(home.score);
          const awayPts = parseIntOrNull(away.score);
          if (homePts !== null && awayPts !== null) {
            teamGames.push({
              team: homeAbbr, date: iso, opponent: awayAbbr, ha: "H",
              pts: homePts, oppPts: awayPts, verified: true, source: "ESPN Public Feed",
              season: inferSeasonFromDate(iso),
            });
            teamGames.push({
              team: awayAbbr, date: iso, opponent: homeAbbr, ha: "A",
              pts: awayPts, oppPts: homePts, verified: true, source: "ESPN Public Feed",
              season: inferSeasonFromDate(iso),
            });
          }
          completedEvents.push({ id: ev.id, iso, homeAbbr, awayAbbr });
        } else if (iso === dates[0]) {
          const gameLabel = `${awayAbbr} @ ${homeAbbr}`;
          const tipOff = comp.status?.type?.shortDetail || ev.date || "";
          for (const teamSide of [away, home]) {
            const abbr = normAbbr(teamSide.team?.abbreviation);
            const opp = abbr === homeAbbr ? awayAbbr : homeAbbr;
            const ha = abbr === homeAbbr ? "H" : "A";
            for (const leader of teamSide.leaders || []) {
              const athlete = leader.leaders?.[0]?.athlete;
              if (!athlete?.displayName) continue;
              slate.push({
                gameDate: iso, game: gameLabel, tipOff,
                player: athlete.displayName, team: abbr, opponent: opp, ha,
                market: leader.name === "rebounds" ? "reb" : leader.name === "assists" ? "ast" : "pts",
                line: null, bookmaker: "", overOdds: null, underOdds: null,
                status: "available", notes: "No sportsbook line loaded; using standard threshold.",
                source: "ESPN Public Feed",
              });
            }
          }
        }
      }
    }

    // Fetch box scores for up to 40 most recent completed games
    await Promise.all(
      completedEvents.slice(0, 40).map(async ({ id, iso, homeAbbr, awayAbbr }) => {
        try {
          const res = await fetch(`${ESPN_BASE}/summary?event=${encodeURIComponent(id)}`);
          if (!res.ok) return;
          const sum = await res.json();
          for (const teamBox of sum.boxscore?.players || []) {
            const abbr = normAbbr(teamBox.team?.abbreviation);
            const opp = abbr === homeAbbr ? awayAbbr : homeAbbr;
            const ha = abbr === homeAbbr ? "H" : "A";
            const statBlock = teamBox.statistics?.[0];
            if (!statBlock) continue;
            const names = statBlock.names || [];
            const idx = {
              min: names.indexOf("MIN"),
              pts: names.indexOf("PTS"),
              fg3: names.indexOf("3PT"),
              reb: names.indexOf("REB"),
              ast: names.indexOf("AST"),
              stl: names.indexOf("STL"),
              blk: names.indexOf("BLK"),
              tov: names.indexOf("TO"),
            };
            for (const ath of statBlock.athletes || []) {
              const name = ath.athlete?.displayName;
              if (!name) continue;
              const stats = ath.stats || [];
              const dnp = Boolean(ath.didNotPlay) || !stats.length;
              const [fg3m, fg3a] = idx.fg3 >= 0 ? parseMadeAttempted(stats[idx.fg3]) : [null, null];
              playerGames.push({
                player: name, team: abbr, date: iso, opponent: opp, ha,
                minutes: dnp || idx.min < 0 ? null : parseMinutes(stats[idx.min]),
                pts: dnp || idx.pts < 0 ? null : parseIntOrNull(stats[idx.pts]),
                fg3m: dnp ? null : fg3m,
                fg3a: dnp ? null : fg3a,
                reb: dnp || idx.reb < 0 ? null : parseIntOrNull(stats[idx.reb]),
                ast: dnp || idx.ast < 0 ? null : parseIntOrNull(stats[idx.ast]),
                stl: dnp || idx.stl < 0 ? null : parseIntOrNull(stats[idx.stl]),
                blk: dnp || idx.blk < 0 ? null : parseIntOrNull(stats[idx.blk]),
                tov: dnp || idx.tov < 0 ? null : parseIntOrNull(stats[idx.tov]),
                dnp,
                notes: ath.reason || (dnp ? "DNP" : ""),
                verified: true,
                source: "ESPN Public Feed",
                season: inferSeasonFromDate(iso),
              });
            }
          }
        } catch {
          // Skip individual failed boxscore without breaking whole feed
        }
      })
    );
  } catch (err) {
    errors.push(`ESPN feed error: ${err.message}`);
  }

  return { playerGames, teamGames, slate, errors };
}

export async function fetchBallDontLieSeason(apiKey, seasonStr, maxPages = 10) {
  const startYear = seasonStartYear(seasonStr);
  if (!apiKey || !startYear) {
    return { playerGames: [], teamGames: [], errors: ["BALLDONTLIE_API_KEY or valid season missing"] };
  }
  const headers = { Authorization: apiKey };
  const playerGames = [];
  const teamGames = [];
  const errors = [];

  try {
    let cursor = null;
    for (let page = 0; page < maxPages; page++) {
      const url = new URL(`${BDL_BASE}/stats`);
      url.searchParams.set("seasons[]", String(startYear));
      url.searchParams.set("per_page", "100");
      if (cursor) url.searchParams.set("cursor", String(cursor));

      const res = await fetch(url, { headers });
      if (!res.ok) { errors.push(`BALLDONTLIE season stats HTTP ${res.status}`); break; }
      const json = await res.json();
      for (const row of json.data || []) {
        const g = row.game, p = row.player, t = row.team;
        if (!g || !p || !t || g.status !== "Final") continue;
        const date = String(g.date || "").slice(0, 10);
        const isHome = g.home_team_id === t.id;
        const oppTeam = isHome ? g.visitor_team?.abbreviation : g.home_team?.abbreviation;
        const min = parseMinutes(row.min);
        const dnp = min === null || min === 0;
        playerGames.push({
          player: `${p.first_name} ${p.last_name}`.trim(),
          team: t.abbreviation || "",
          date,
          opponent: oppTeam || "",
          ha: isHome ? "H" : "A",
          minutes: min,
          pts: dnp ? null : parseIntOrNull(row.pts),
          fg3m: dnp ? null : parseIntOrNull(row.fg3m),
          fg3a: dnp ? null : parseIntOrNull(row.fg3a),
          reb: dnp ? null : parseIntOrNull(row.reb),
          ast: dnp ? null : parseIntOrNull(row.ast),
          stl: dnp ? null : parseIntOrNull(row.stl),
          blk: dnp ? null : parseIntOrNull(row.blk),
          tov: dnp ? null : parseIntOrNull(row.turnover),
          dnp,
          notes: dnp ? "DNP" : "",
          verified: true,
          source: "BALLDONTLIE (Historical)",
          season: seasonStr,
        });
      }
      cursor = json.meta?.next_cursor;
      if (!cursor) break;
    }

    const gUrl = new URL(`${BDL_BASE}/games`);
    gUrl.searchParams.set("seasons[]", String(startYear));
    gUrl.searchParams.set("per_page", "100");
    const gRes = await fetch(gUrl, { headers });
    if (gRes.ok) {
      const gJson = await gRes.json();
      for (const g of gJson.data || []) {
        if (g.status !== "Final") continue;
        const date = String(g.date || "").slice(0, 10);
        const home = g.home_team?.abbreviation, away = g.visitor_team?.abbreviation;
        if (home && Number.isFinite(g.home_team_score) && Number.isFinite(g.visitor_team_score)) {
          teamGames.push({
            team: home, date, opponent: away || "", ha: "H",
            pts: g.home_team_score, oppPts: g.visitor_team_score,
            verified: true, source: "BALLDONTLIE (Historical)", season: seasonStr,
          });
          teamGames.push({
            team: away || "", date, opponent: home, ha: "A",
            pts: g.visitor_team_score, oppPts: g.home_team_score,
            verified: true, source: "BALLDONTLIE (Historical)", season: seasonStr,
          });
        }
      }
    }
  } catch (err) {
    errors.push(`BALLDONTLIE historical error: ${err.message}`);
  }
  return { playerGames, teamGames, errors };
}

export async function fetchEspnSeasonSample(seasonStr) {
  const startYear = seasonStartYear(seasonStr);
  if (!startYear) return { playerGames: [], teamGames: [], errors: ["Invalid season"] };
  // Anchor dates across the regular season (Christmas Day, mid-Jan, early-Mar)
  const anchorDates = [
    `${startYear}-12-25`,
    `${startYear + 1}-01-15`,
    `${startYear + 1}-03-01`,
  ];
  const playerGames = [];
  const teamGames = [];
  const errors = [];

  try {
    const scoreboards = await Promise.all(
      anchorDates.map(async (iso) => {
        const res = await fetch(`${ESPN_BASE}/scoreboard?dates=${espnDate(iso)}`);
        if (!res.ok) return { iso, events: [] };
        const json = await res.json();
        return { iso, events: json.events || [] };
      })
    );

    const completedEvents = [];
    for (const { iso, events } of scoreboards) {
      for (const ev of events) {
        const comp = ev.competitions?.[0];
        if (!comp || !comp.status?.type?.completed) continue;
        const home = comp.competitors?.find((c) => c.homeAway === "home");
        const away = comp.competitors?.find((c) => c.homeAway === "away");
        if (!home || !away) continue;
        const homeAbbr = normAbbr(home.team?.abbreviation);
        const awayAbbr = normAbbr(away.team?.abbreviation);
        const homePts = parseIntOrNull(home.score);
        const awayPts = parseIntOrNull(away.score);
        if (homePts !== null && awayPts !== null) {
          teamGames.push({
            team: homeAbbr, date: iso, opponent: awayAbbr, ha: "H",
            pts: homePts, oppPts: awayPts, verified: true,
            source: "ESPN Public Feed (Historical)", season: seasonStr,
          });
          teamGames.push({
            team: awayAbbr, date: iso, opponent: homeAbbr, ha: "A",
            pts: awayPts, oppPts: homePts, verified: true,
            source: "ESPN Public Feed (Historical)", season: seasonStr,
          });
        }
        completedEvents.push({ id: ev.id, iso, homeAbbr, awayAbbr });
      }
    }

    await Promise.all(
      completedEvents.slice(0, 15).map(async ({ id, iso, homeAbbr, awayAbbr }) => {
        try {
          const res = await fetch(`${ESPN_BASE}/summary?event=${encodeURIComponent(id)}`);
          if (!res.ok) return;
          const sum = await res.json();
          for (const teamBox of sum.boxscore?.players || []) {
            const abbr = teamBox.team?.abbreviation || "";
            const opp = abbr === homeAbbr ? awayAbbr : homeAbbr;
            const ha = abbr === homeAbbr ? "H" : "A";
            const statBlock = teamBox.statistics?.[0];
            if (!statBlock) continue;
            const names = statBlock.names || [];
            const idx = {
              min: names.indexOf("MIN"), pts: names.indexOf("PTS"),
              fg3: names.indexOf("3PT"), reb: names.indexOf("REB"), ast: names.indexOf("AST"),
              stl: names.indexOf("STL"), blk: names.indexOf("BLK"), tov: names.indexOf("TO"),
            };
            for (const ath of statBlock.athletes || []) {
              const name = ath.athlete?.displayName;
              if (!name) continue;
              const stats = ath.stats || [];
              const dnp = Boolean(ath.didNotPlay) || !stats.length;
              const [fg3m, fg3a] = idx.fg3 >= 0 ? parseMadeAttempted(stats[idx.fg3]) : [null, null];
              playerGames.push({
                player: name, team: abbr, date: iso, opponent: opp, ha,
                minutes: dnp || idx.min < 0 ? null : parseMinutes(stats[idx.min]),
                pts: dnp || idx.pts < 0 ? null : parseIntOrNull(stats[idx.pts]),
                fg3m: dnp ? null : fg3m, fg3a: dnp ? null : fg3a,
                reb: dnp || idx.reb < 0 ? null : parseIntOrNull(stats[idx.reb]),
                ast: dnp || idx.ast < 0 ? null : parseIntOrNull(stats[idx.ast]),
                stl: dnp || idx.stl < 0 ? null : parseIntOrNull(stats[idx.stl]),
                blk: dnp || idx.blk < 0 ? null : parseIntOrNull(stats[idx.blk]),
                tov: dnp || idx.tov < 0 ? null : parseIntOrNull(stats[idx.tov]),
                dnp,
                notes: ath.reason || (dnp ? "DNP" : ""),
                verified: true,
                source: "ESPN Public Feed (Historical)",
                season: seasonStr,
              });
            }
          }
        } catch {
          // Skip individual failed boxscore
        }
      })
    );
  } catch (err) {
    errors.push(`ESPN historical error: ${err.message}`);
  }
  return { playerGames, teamGames, errors };
}
