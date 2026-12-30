import { test } from "node:test";
import assert from "node:assert/strict";
import {
  THRESHOLDS, DECADE_SEASONS, appearances, windowGames, hitRate, formatRate, sampleLabel,
  playerRows, teamRows, parseCSV, consistency, statValue, filterGames,
  opponentDefenseRanks, currentStreak, heatTier, inferSeason, filterBySeason, isCrossSeason,
  stdDev, per36, hotTrends,
  normalizePlayerName, americanToImpliedProb, noVigProb, edgePct, bestLineAcrossBooks,
  teammateSplit, sgpCorrelation, parseQueryFilter
} from "../js/engine.js";
import { SEED } from "../js/data.js";

const g = (player, date, o = {}) => ({
  player, team: "T", date, opponent: "X", ha: "H", minutes: 30,
  pts: null, fg3m: null, fg3a: null, reb: null, ast: null,
  dnp: false, notes: "", verified: true, source: "s", ...o
});

test("thresholds", () => {
  assert.deepEqual(THRESHOLDS.team, [110, 115, 120, 125]);
  assert.deepEqual(THRESHOLDS.pra, [20, 25, 30, 35, 40]);
  assert.deepEqual(THRESHOLDS.pr, [15, 20, 25, 30]);
  assert.deepEqual(THRESHOLDS.pa, [15, 20, 25, 30]);
  assert.deepEqual(THRESHOLDS.ra, [8, 10, 12, 15]);
});

test("hit-rate math", () => {
  const list = [10, 5, 8, 4].map((reb, i) => g("A", `2026-11-0${i + 1}`, { reb }));
  assert.deepEqual(hitRate(list, "reb", 5), { hits: 3, n: 4, pct: 75 });
  assert.deepEqual(hitRate([], "reb", 5), { hits: 0, n: 0, pct: null });
});

test("null exclusion", () => {
  const list = [g("A", "2026-11-01", { reb: 10 }), g("A", "2026-11-02", { reb: null })];
  assert.equal(hitRate(list, "reb", 5).n, 1);
});

test("combo markets and partial-null exclusion", () => {
  const gFull = g("A", "2026-11-01", { pts: 22, reb: 8, ast: 6 });
  const gPartial = g("A", "2026-11-02", { pts: 25, reb: 10, ast: null });
  assert.equal(statValue(gFull, "pra"), 36);
  assert.equal(statValue(gFull, "pr"), 30);
  assert.equal(statValue(gFull, "pa"), 28);
  assert.equal(statValue(gFull, "ra"), 14);
  assert.equal(statValue(gPartial, "pra"), null);
  assert.equal(statValue(gPartial, "pr"), 35);
  assert.equal(statValue(gPartial, "pa"), null);
  assert.equal(statValue(gPartial, "ra"), null);
  const r = hitRate([gFull, gPartial], "pra", 30);
  assert.deepEqual(r, { hits: 1, n: 1, pct: 100 });
});

test("over/under with .5 prop lines", () => {
  const list = [25, 24, 30, 18].map((pts, i) => g("A", `2026-11-0${i + 1}`, { pts }));
  assert.deepEqual(hitRate(list, "pts", 24.5, "over"), { hits: 2, n: 4, pct: 50 });
  assert.deepEqual(hitRate(list, "pts", 24.5, "under"), { hits: 2, n: 4, pct: 50 });
  assert.deepEqual(hitRate(list, "pts", 24, "under"), { hits: 2, n: 4, pct: 50 });
});

test("DNP exclusion + newest first", () => {
  const games = [g("A", "2026-11-01", { reb: 1 }), g("A", "2026-11-03", { dnp: true }), g("A", "2026-11-02", { reb: 2 }), g("B", "2026-11-04")];
  const a = appearances(games, "A");
  assert.deepEqual(a.map((x) => x.date), ["2026-11-02", "2026-11-01"]);
});

test("windows smaller than requested", () => {
  const list = Array.from({ length: 7 }, (_, i) => i);
  assert.equal(windowGames(list, 10).length, 7);
  assert.equal(windowGames(list, 5).length, 5);
  assert.equal(windowGames(list, "season").length, 7);
  const rows = playerRows(list.map((i) => g("A", `2026-10-1${i}`, { reb: 9 })), 20);
  assert.equal(rows[0].gp, 7);
  assert.equal(rows[0].rates.reb_8.n, 7);
});

test("filterGames home/away & h2h", () => {
  const games = [
    g("A", "2026-11-01", { ha: "H", opponent: "BOS", pts: 25 }),
    g("A", "2026-11-02", { ha: "A", opponent: "BOS", pts: 15 }),
    g("A", "2026-11-03", { ha: "H", opponent: "NYK", pts: 30 }),
  ];
  assert.equal(filterGames(games, { ha: "H" }).length, 2);
  assert.equal(filterGames(games, { opponent: "bos" }).length, 2);
  assert.equal(filterGames(games, { ha: "A", opponent: "BOS" }).length, 1);
});

test("currentStreak and heatTier", () => {
  const apps = [
    g("A", "2026-11-04", { pts: 25 }),
    g("A", "2026-11-03", { pts: 22 }),
    g("A", "2026-11-02", { pts: 18 }),
    g("A", "2026-11-01", { pts: 30 }),
  ];
  assert.equal(currentStreak(apps, "pts", 20, "over"), 2);
  assert.equal(currentStreak(apps, "pts", 24.5, "under"), 0);
  assert.equal(heatTier(80), "hot");
  assert.equal(heatTier(60), "warm");
  assert.equal(heatTier(40), "cold");
  assert.equal(heatTier(null), "none");
});

test("formatRate", () => {
  assert.equal(formatRate({ hits: 8, n: 10, pct: 80 }), "8/10 (80%)");
  assert.equal(formatRate({ hits: 2, n: 3, pct: 66.67 }), "2/3 (67%)");
  assert.equal(formatRate({ hits: 0, n: 0, pct: null }), "—");
});

test("sampleLabel boundaries", () => {
  const exp = [
    [0, "No sample"], [1, "Very small sample"], [4, "Very small sample"],
    [5, "Early sample"], [9, "Early sample"], [10, "Developing sample"],
    [19, "Developing sample"], [20, "Larger sample"]
  ];
  for (const [n, l] of exp) assert.equal(sampleLabel(n), l);
});

test("CSV parse + errors", () => {
  const ok = parseCSV('player,team,date,reb,pts,dnp,notes\n"Doe, J",NYK,2026-11-01,10,,false,"say ""hi"""\n', "player");
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.records[0].player, "Doe, J");
  assert.equal(ok.records[0].reb, 10);
  assert.equal(ok.records[0].pts, null);
  assert.equal(ok.records[0].notes, 'say "hi"');
  const bad = parseCSV("player,team,date,reb\nA,NYK,11/1/26,x\n,NYK,2026-11-01,3\n", "player");
  assert.equal(bad.records.length, 0);
  assert.ok(bad.errors.some((e) => /Line 2.*reb/.test(e)));
  assert.ok(bad.errors.some((e) => /Line 2.*date/.test(e)));
  assert.ok(bad.errors.some((e) => /Line 3.*player/.test(e)));
  assert.match(parseCSV("team,date\nNYK,2026-11-01", "team").errors[0], /Missing required/);
  assert.equal(parseCSV("", "team").errors.length, 1);
  const t = parseCSV("team,date,pts,oppPts\nNYK,2026-11-01,112,100\n", "team");
  assert.equal(t.records[0].oppPts, 100);
});

test("team rows and opponentDefenseRanks", () => {
  const tg = [["A", 120, 112], ["A", 110, 108], ["A", 125, 110], ["B", 100, 95], ["B", 116, 101]].map(([team, pts, oppPts], i) =>
    ({ team, date: `2026-11-0${i + 1}`, opponent: "X", ha: "H", pts, oppPts, verified: true, source: "s" }));
  const rows = teamRows(tg, "season");
  assert.equal(rows[0].team, "A");
  assert.equal(rows[0].gp, 3);
  assert.equal(formatRate(rows[0].rates[115]), "2/3 (67%)");
  assert.equal(rows[1].ppg, 108);
  assert.equal(rows[1].oppPpg, 98);
  assert.equal(rows[1].defRank, 1);
  assert.equal(rows[0].defRank, 2);
  const ranks = opponentDefenseRanks(tg);
  assert.equal(ranks.B.rank, 1);
  assert.equal(ranks.A.rank, 2);
});

test("consistency", () => {
  const games = [
    ...Array.from({ length: 10 }, (_, i) => g("A", `2026-10-${10 + i}`, { reb: 10 })),
    ...Array.from({ length: 4 }, (_, i) => g("B", `2026-10-${10 + i}`, { reb: 10 }))
  ];
  const c = consistency(games, "reb", 8);
  assert.deepEqual(c.map((x) => x.player), ["A"]);
});

test("seed is rebounds-only, unverified", () => {
  assert.equal(SEED.playerGames.length, 60);
  assert.ok(SEED.playerGames.every((x) => x.pts === null && x.ast === null && !x.verified));
  const sab = playerRows(SEED.playerGames, 5).find((r) => r.player === "Domantas Sabonis");
  assert.equal(formatRate(sab.rates.reb_15), "3/5 (60%)");
  assert.ok(sab.unverified);
  assert.equal(SEED.teamGames.length, 0);
});

test("decade seasons, inferSeason, filterBySeason, isCrossSeason", () => {
  assert.equal(DECADE_SEASONS[0], "2026-27");
  assert.equal(DECADE_SEASONS[DECADE_SEASONS.length - 1], "2023-24");
  assert.equal(DECADE_SEASONS.length, 4);
  assert.equal(inferSeason("2023-10-24"), "2023-24");
  assert.equal(inferSeason("2024-04-14"), "2023-24");
  assert.equal(inferSeason("2020-12-25"), "2020-21");
  assert.equal(inferSeason("bad"), "");

  const g1 = g("A", "2024-03-01", { pts: 25 });
  const g2 = g("A", "2025-03-01", { pts: 30 });
  assert.equal(filterBySeason([g1, g2], "2023-24").length, 1);
  assert.equal(filterBySeason([g1, g2], "all").length, 2);
  assert.equal(isCrossSeason([g1, g2]), true);
  assert.equal(isCrossSeason([g1]), false);

  const csv = parseCSV("player,team,date,pts\nA,DEN,2022-11-15,28\n", "player");
  assert.equal(csv.records[0].season, "2022-23");
});

test("stl, blk, sb (stocks), tov, dd, td props", () => {
  const g1 = g("Jokic", "2026-12-01", { pts: 28, reb: 12, ast: 11, stl: 2, blk: 1, tov: 3 });
  const g2 = g("Jokic", "2026-12-02", { pts: 22, reb: 10, ast: 8, stl: 1, blk: null, tov: 2 });
  const g3 = g("Jokic", "2026-12-03", { pts: 18, reb: 7, ast: null, stl: 0, blk: 2, tov: 1 });

  assert.equal(statValue(g1, "sb"), 3);
  assert.equal(statValue(g2, "sb"), null);
  assert.equal(statValue(g1, "dd"), 1);
  assert.equal(statValue(g1, "td"), 1);
  assert.equal(statValue(g2, "dd"), 1);
  assert.equal(statValue(g2, "td"), 0);
  assert.equal(statValue(g3, "dd"), null);

  assert.deepEqual(hitRate([g1, g2, g3], "stl", 1), { hits: 2, n: 3, pct: (2 / 3) * 100 });
  assert.deepEqual(hitRate([g1, g2, g3], "tov", 2.5, "under"), { hits: 2, n: 3, pct: (2 / 3) * 100 });
  assert.deepEqual(hitRate([g1, g2, g3], "dd", 1), { hits: 2, n: 2, pct: 100 });
  assert.deepEqual(hitRate([g1, g2, g3], "td", 1), { hits: 1, n: 2, pct: 50 });

  const csv = parseCSV("player,team,date,pts,stl,blk,tov\nA,DEN,2026-12-01,25,2,1,3\n", "player");
  assert.equal(csv.records[0].stl, 2);
  assert.equal(csv.records[0].blk, 1);
  assert.equal(csv.records[0].tov, 3);
});

test("stdDev, per36, team consistencyRank, and hotTrends", () => {
  assert.equal(stdDev([100]), null);
  assert.equal(stdDev([100, 100, 100]), 0);
  assert.equal(stdDev([100, 120]), 10);

  const games = [
    g("Jokic", "2026-12-03", { minutes: 36, pts: 30, reb: 12, ast: 10 }),
    g("Jokic", "2026-12-02", { minutes: 18, pts: 15, reb: 6, ast: 5 }),
    g("Jokic", "2026-12-01", { minutes: 36, pts: 24, reb: 12, ast: 10 }),
  ];
  assert.equal(Math.round(per36(games, "pts") * 10) / 10, 27.6);
  assert.equal(per36([g("X", "2026-12-01", { minutes: 0, pts: 10 })], "pts"), null);

  const tg = [
    { team: "BOS", date: "2026-12-01", opponent: "A", ha: "H", pts: 110, oppPts: 100 },
    { team: "BOS", date: "2026-12-02", opponent: "B", ha: "A", pts: 110, oppPts: 102 },
    { team: "NYK", date: "2026-12-01", opponent: "A", ha: "H", pts: 100, oppPts: 98 },
    { team: "NYK", date: "2026-12-02", opponent: "B", ha: "A", pts: 130, oppPts: 110 },
  ];
  const tRows = teamRows(tg, "season");
  const bos = tRows.find((r) => r.team === "BOS");
  const nyk = tRows.find((r) => r.team === "NYK");
  assert.equal(bos.ptsStdDev, 0);
  assert.equal(bos.consistencyRank, 1);
  assert.equal(nyk.consistencyRank, 2);

  const trends = hotTrends(games, { window: 5, minPct: 60, minN: 3, markets: ["pts"] });
  assert.ok(trends.some((t) => t.player === "Jokic" && t.threshold === 20));
});

test("normalizePlayerName, odds/EV math, teammateSplit, rest/min filters, sgpCorrelation, parseQueryFilter", () => {
  assert.equal(normalizePlayerName("Jimmy Butler III"), "jimmy butler");
  assert.equal(normalizePlayerName("P.J. Washington Jr."), "pj washington");

  assert.equal(Math.round(americanToImpliedProb(-110) * 1000) / 1000, 0.524);
  assert.equal(americanToImpliedProb(100), 0.5);
  const nv = noVigProb(-110, -110);
  assert.equal(Math.round(nv.over * 100), 50);
  assert.ok(edgePct(70, 0.5) > 19.9);

  const best = bestLineAcrossBooks([
    { bookmaker: "FanDuel", line: 24.5, overOdds: -115, underOdds: -105 },
    { bookmaker: "DraftKings", line: 23.5, overOdds: -110, underOdds: -110 },
  ], "over");
  assert.equal(best.best.bookmaker, "DraftKings");
  assert.equal(best.lineDiscrepancy, 1);

  const splitGames = [
    g("Maxey", "2026-12-01", { team: "PHI", pts: 22, minutes: 34 }),
    g("Embiid", "2026-12-01", { team: "PHI", pts: 30, dnp: false }),
    g("Maxey", "2026-12-02", { team: "PHI", pts: 36, minutes: 38 }),
    g("Embiid", "2026-12-02", { team: "PHI", dnp: true }),
  ];
  const sp = teammateSplit(splitGames, "Maxey", "Embiid");
  assert.equal(sp.withGames.length, 1);
  assert.equal(sp.withoutGames.length, 1);
  assert.equal(sp.withoutGames[0].pts, 36);

  const b2bOnly = filterGames(appearances(splitGames, "Maxey"), { restFilter: "b2b", minMinutes: 35 });
  assert.equal(b2bOnly.length, 1);
  assert.equal(b2bOnly[0].date, "2026-12-02");

  const corr = sgpCorrelation(splitGames, [
    { player: "Maxey", market: "pts", threshold: 20, direction: "over" },
    { player: "Embiid", market: "pts", threshold: 25, direction: "over" },
  ]);
  assert.equal(corr.sharedGames, 1);
  assert.equal(corr.bothHit, 1);
  assert.equal(corr.combinedPct, 100);

  const parsed = parseQueryFilter("pts 20+ >= 70% home");
  assert.deepEqual(parsed, { market: "pts", threshold: 20, minPct: 70, ha: "H" });
});
