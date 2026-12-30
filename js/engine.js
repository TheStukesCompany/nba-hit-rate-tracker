export const DECADE_SEASONS = ["2026-27", "2025-26", "2024-25", "2023-24", "2022-23", "2021-22", "2020-21"];

export const THRESHOLDS = {
  pts: [20, 25, 30],
  fg3m: [1, 2, 3, 4],
  reb: [5, 8, 10, 12, 15],
  ast: [3, 5, 7, 10],
  stl: [1, 2, 3],
  blk: [1, 2, 3],
  sb: [1, 2, 3, 4],
  tov: [1, 2, 3, 4],
  dd: [1],
  td: [1],
  pra: [20, 25, 30, 35, 40],
  pr: [15, 20, 25, 30],
  pa: [15, 20, 25, 30],
  ra: [8, 10, 12, 15],
  team: [110, 115, 120, 125],
};

const PLAYER_STATS = ["pts", "fg3m", "reb", "ast", "stl", "blk", "sb", "tov", "dd", "td", "pra", "pr", "pa", "ra"];
const COMBO_PARTS = {
  pra: ["pts", "reb", "ast"],
  pr: ["pts", "reb"],
  pa: ["pts", "ast"],
  ra: ["reb", "ast"],
  sb: ["stl", "blk"],
};

const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export function inferSeason(dateStr) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
  const [y, m] = dateStr.split("-").map(Number);
  const startYear = m >= 10 ? y : y - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

export function filterBySeason(games, season) {
  if (!season || season === "all") return games;
  return games.filter((g) => (g.season || inferSeason(g.date)) === season);
}

export function isCrossSeason(games) {
  const seasons = new Set();
  for (const g of games) {
    const s = g.season || inferSeason(g.date);
    if (s) seasons.add(s);
    if (seasons.size > 1) return true;
  }
  return false;
}

export function statValue(game, stat) {
  if (!game) return null;
  if (stat === "dd" || stat === "td") {
    if (!isNum(game.pts) || !isNum(game.reb) || !isNum(game.ast)) return null;
    const cats = [game.pts, game.reb, game.ast, game.stl, game.blk].filter((v) => isNum(v) && v >= 10).length;
    return stat === "dd" ? (cats >= 2 ? 1 : 0) : (cats >= 3 ? 1 : 0);
  }
  const parts = COMBO_PARTS[stat];
  if (parts) {
    let sum = 0;
    for (const p of parts) {
      if (!isNum(game[p])) return null;
      sum += game[p];
    }
    return sum;
  }
  return isNum(game[stat]) ? game[stat] : null;
}

export function appearances(games, player) {
  return games.filter((g) => g.player === player && !g.dnp).slice().sort(byDateDesc);
}

export function windowGames(list, w) {
  if (w === "season" || w == null) return list.slice();
  return list.slice(0, Number(w));
}

export function filterGames(list, { ha, opponent } = {}) {
  const opp = opponent ? String(opponent).trim().toLowerCase() : "";
  return list.filter((g) => {
    if (ha && g.ha !== ha) return false;
    if (opp && String(g.opponent || "").trim().toLowerCase() !== opp) return false;
    return true;
  });
}

export function hitRate(list, stat, T, direction = "over") {
  let hits = 0, n = 0;
  const isUnder = direction === "under";
  for (const g of list) {
    const v = statValue(g, stat);
    if (!isNum(v)) continue;
    n++;
    const hit = isUnder ? (Number.isInteger(T) ? v <= T : v < T) : v >= T;
    if (hit) hits++;
  }
  return { hits, n, pct: n ? (hits / n) * 100 : null };
}

export function currentStreak(list, stat, T, direction = "over") {
  const isUnder = direction === "under";
  let streak = 0;
  for (const g of list) {
    const v = statValue(g, stat);
    if (!isNum(v)) break;
    const hit = isUnder ? (Number.isInteger(T) ? v <= T : v < T) : v >= T;
    if (hit) streak++;
    else break;
  }
  return streak;
}

export function heatTier(pct) {
  if (!isNum(pct)) return "none";
  if (pct >= 70) return "hot";
  if (pct >= 50) return "warm";
  return "cold";
}

export function formatRate(r) {
  if (!r || !r.n) return "—";
  return `${r.hits}/${r.n} (${Math.round((r.hits / r.n) * 100)}%)`;
}

export function sampleLabel(n) {
  if (!isNum(n) || n < 1) return "No sample";
  if (n <= 4) return "Very small sample";
  if (n <= 9) return "Early sample";
  if (n <= 19) return "Developing sample";
  return "Larger sample";
}

function avg(list, stat) {
  const vals = list.map((g) => statValue(g, stat)).filter(isNum);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

export function playerRows(games, window, filters) {
  const players = [...new Set(games.map((g) => g.player))];
  return players.map((player) => {
    const allApps = appearances(games, player);
    const filtered = filters ? filterGames(allApps, filters) : allApps;
    const list = windowGames(filtered, window);
    const rates = {};
    for (const s of PLAYER_STATS) for (const T of THRESHOLDS[s]) rates[`${s}_${T}`] = hitRate(list, s, T);
    const both = list.filter((g) => isNum(g.fg3m) && isNum(g.fg3a));
    const fga = both.reduce((a, g) => a + g.fg3a, 0);
    const fgm = both.reduce((a, g) => a + g.fg3m, 0);
    const latest = allApps[0] || games.find((g) => g.player === player);
    return {
      player,
      team: latest ? latest.team : "",
      gp: list.length,
      rates,
      avg: {
        pts: avg(list, "pts"),
        fg3m: avg(list, "fg3m"),
        reb: avg(list, "reb"),
        ast: avg(list, "ast"),
        stl: avg(list, "stl"),
        blk: avg(list, "blk"),
        sb: avg(list, "sb"),
        tov: avg(list, "tov"),
        pra: avg(list, "pra"),
        pr: avg(list, "pr"),
        pa: avg(list, "pa"),
        ra: avg(list, "ra"),
        fg3pct: fga ? (fgm / fga) * 100 : null,
      },
      unverified: list.some((g) => !g.verified),
    };
  });
}

export function opponentDefenseRanks(teamGames) {
  const teams = [...new Set(teamGames.map((g) => g.team))];
  const entries = teams.map((team) => {
    const list = teamGames.filter((g) => g.team === team);
    const oppPpg = avg(list, "oppPts");
    return { team, gp: list.length, oppPpg };
  }).filter((e) => isNum(e.oppPpg));
  entries.sort((a, b) => a.oppPpg - b.oppPpg);
  const map = {};
  entries.forEach((e, idx) => {
    map[e.team] = { gp: e.gp, oppPpg: e.oppPpg, rank: idx + 1 };
  });
  return map;
}

export function teamRows(teamGames, window) {
  const teams = [...new Set(teamGames.map((g) => g.team))];
  const defMap = opponentDefenseRanks(teamGames);
  const rows = teams.map((team) => {
    const list = windowGames(teamGames.filter((g) => g.team === team).sort(byDateDesc), window);
    const rates = {};
    for (const T of THRESHOLDS.team) rates[T] = hitRate(list, "pts", T);
    const ptsVals = list.map((g) => g.pts).filter(isNum);
    return {
      team,
      gp: list.length,
      rates,
      ppg: avg(list, "pts"),
      oppPpg: avg(list, "oppPts"),
      defRank: defMap[team]?.rank ?? null,
      ptsStdDev: stdDev(ptsVals),
      consistencyRank: null,
    };
  });

  const withSd = rows.filter((r) => isNum(r.ptsStdDev)).slice().sort((a, b) => a.ptsStdDev - b.ptsStdDev);
  withSd.forEach((r, idx) => { r.consistencyRank = idx + 1; });

  return rows.sort((a, b) => (b.ppg ?? -Infinity) - (a.ppg ?? -Infinity));
}

export function stdDev(values) {
  const nums = (values || []).filter(isNum);
  if (nums.length < 2) return null;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((sum, v) => sum + (v - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

export function per36(games, stat) {
  let totalStat = 0, totalMin = 0;
  for (const g of games || []) {
    if (!isNum(g.minutes) || g.minutes <= 0) continue;
    const v = statValue(g, stat);
    if (!isNum(v)) continue;
    totalStat += v;
    totalMin += g.minutes;
  }
  return totalMin > 0 ? (totalStat / totalMin) * 36 : null;
}

export function hotTrends(playerGames, {
  window = 5,
  minPct = 70,
  minN = 3,
  markets = ["pts", "reb", "ast", "fg3m", "stl", "blk", "pra"],
} = {}) {
  const players = [...new Set(playerGames.map((g) => g.player))];
  const out = [];
  for (const player of players) {
    const apps = appearances(playerGames, player);
    const list = windowGames(apps, window);
    const team = apps[0]?.team || "";
    for (const market of markets) {
      for (const threshold of THRESHOLDS[market] || []) {
        const rate = hitRate(list, market, threshold, "over");
        if (rate.n < minN || rate.pct == null || rate.pct < minPct) continue;
        const streak = currentStreak(apps, market, threshold, "over");
        out.push({ player, team, market, threshold, rate, streak });
      }
    }
  }
  return out.sort((a, b) => b.rate.pct - a.rate.pct || b.streak - a.streak || b.rate.n - a.rate.n);
}

const FIELDS = {
  player: ["player", "team", "date", "opponent", "ha", "minutes", "pts", "fg3m", "fg3a", "reb", "ast", "stl", "blk", "tov", "dnp", "notes", "verified", "source", "season"],
  team: ["team", "date", "opponent", "ha", "pts", "oppPts", "verified", "source", "season"],
};
const NUMERIC = { player: ["minutes", "pts", "fg3m", "fg3a", "reb", "ast", "stl", "blk", "tov"], team: ["pts", "oppPts"] };
const REQUIRED_NUM = { player: [], team: ["pts", "oppPts"] };

function splitCSV(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(f); rows.push(row); row = []; f = "";
    } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
}

const toBool = (v) => /^(true|1|yes|y)$/i.test(String(v).trim());

export function parseCSV(text, kind) {
  const errors = [], records = [];
  if (!FIELDS[kind]) return { records, errors: [`Unknown kind "${kind}"`] };
  const rows = splitCSV(String(text ?? ""));
  if (!rows.length) return { records, errors: ["Empty CSV"] };
  const header = rows[0].map((h) => h.trim());
  const required = kind === "player" ? ["player", "team", "date"] : ["team", "date", "pts", "oppPts"];
  const missing = required.filter((h) => !header.includes(h));
  if (missing.length) return { records, errors: [`Missing required column(s): ${missing.join(", ")}`] };
  for (let r = 1; r < rows.length; r++) {
    const line = r + 1, raw = {};
    header.forEach((h, i) => { raw[h] = (rows[r][i] ?? "").trim(); });
    const rec = {}; let bad = false;
    for (const fld of FIELDS[kind]) {
      const v = raw[fld] ?? "";
      if (NUMERIC[kind].includes(fld)) {
        if (v === "") {
          if (REQUIRED_NUM[kind].includes(fld)) { errors.push(`Line ${line}: ${fld} is required`); bad = true; }
          rec[fld] = null;
        } else if (!Number.isFinite(Number(v))) {
          errors.push(`Line ${line}: ${fld} "${v}" is not a number`); bad = true;
        } else rec[fld] = Number(v);
      } else if (fld === "dnp" || fld === "verified") rec[fld] = toBool(v);
      else rec[fld] = v;
    }
    for (const fld of required) if (!NUMERIC[kind].includes(fld) && !rec[fld]) { errors.push(`Line ${line}: ${fld} is required`); bad = true; }
    if (rec.date && !/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) { errors.push(`Line ${line}: date "${rec.date}" must be YYYY-MM-DD`); bad = true; }
    if (rec.ha && !/^[HA]$/.test(rec.ha)) { errors.push(`Line ${line}: ha must be H or A`); bad = true; }
    if (!rec.season && rec.date) rec.season = inferSeason(rec.date);
    if (!bad) records.push(rec);
  }
  return { records, errors };
}

export function consistency(games, stat, T, minN = 10, direction = "over") {
  const players = [...new Set(games.map((g) => g.player))];
  return players
    .map((player) => ({ player, rate: hitRate(appearances(games, player), stat, T, direction) }))
    .filter((x) => x.rate.n >= minN)
    .sort((a, b) => b.rate.pct - a.rate.pct || b.rate.n - a.rate.n);
}
