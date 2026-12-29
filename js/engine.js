export const THRESHOLDS = {
  pts: [20, 25, 30], fg3m: [1, 2, 3, 4], reb: [5, 8, 10, 12, 15],
  ast: [3, 5, 7, 10], team: [110, 115, 120, 125],
};
const PLAYER_STATS = ["pts", "fg3m", "reb", "ast"];
const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export function appearances(games, player) {
  return games.filter((g) => g.player === player && !g.dnp).slice().sort(byDateDesc);
}

export function windowGames(list, w) {
  if (w === "season" || w == null) return list.slice();
  return list.slice(0, Number(w));
}

export function hitRate(list, stat, T) {
  let hits = 0, n = 0;
  for (const g of list) {
    const v = g[stat];
    if (!isNum(v)) continue;
    n++;
    if (v >= T) hits++;
  }
  return { hits, n, pct: n ? (hits / n) * 100 : null };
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
  const vals = list.map((g) => g[stat]).filter(isNum);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

export function playerRows(games, window) {
  const players = [...new Set(games.map((g) => g.player))];
  return players.map((player) => {
    const apps = appearances(games, player);
    const list = windowGames(apps, window);
    const rates = {};
    for (const s of PLAYER_STATS) for (const T of THRESHOLDS[s]) rates[`${s}_${T}`] = hitRate(list, s, T);
    const both = list.filter((g) => isNum(g.fg3m) && isNum(g.fg3a));
    const fga = both.reduce((a, g) => a + g.fg3a, 0);
    const fgm = both.reduce((a, g) => a + g.fg3m, 0);
    const latest = apps[0] || games.find((g) => g.player === player);
    return {
      player, team: latest ? latest.team : "", gp: list.length, rates,
      avg: { pts: avg(list, "pts"), fg3m: avg(list, "fg3m"), reb: avg(list, "reb"),
             ast: avg(list, "ast"), fg3pct: fga ? (fgm / fga) * 100 : null },
      unverified: list.some((g) => !g.verified),
    };
  });
}

export function teamRows(teamGames, window) {
  const teams = [...new Set(teamGames.map((g) => g.team))];
  return teams.map((team) => {
    const list = windowGames(teamGames.filter((g) => g.team === team).sort(byDateDesc), window);
    const rates = {};
    for (const T of THRESHOLDS.team) rates[T] = hitRate(list, "pts", T);
    return { team, gp: list.length, rates, ppg: avg(list, "pts") };
  }).sort((a, b) => (b.ppg ?? -Infinity) - (a.ppg ?? -Infinity));
}

const FIELDS = {
  player: ["player", "team", "date", "opponent", "ha", "minutes", "pts", "fg3m", "fg3a", "reb", "ast", "dnp", "notes", "verified", "source"],
  team: ["team", "date", "opponent", "ha", "pts", "oppPts", "verified", "source"],
};
const NUMERIC = { player: ["minutes", "pts", "fg3m", "fg3a", "reb", "ast"], team: ["pts", "oppPts"] };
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
    if (!bad) records.push(rec);
  }
  return { records, errors };
}

export function consistency(games, stat, T, minN = 10) {
  const players = [...new Set(games.map((g) => g.player))];
  return players
    .map((player) => ({ player, rate: hitRate(appearances(games, player), stat, T) }))
    .filter((x) => x.rate.n >= minN)
    .sort((a, b) => b.rate.pct - a.rate.pct || b.rate.n - a.rate.n);
}
