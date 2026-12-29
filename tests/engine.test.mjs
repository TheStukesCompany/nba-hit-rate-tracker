import { test } from "node:test";
import assert from "node:assert/strict";
import { THRESHOLDS, appearances, windowGames, hitRate, formatRate, sampleLabel,
  playerRows, teamRows, parseCSV, consistency } from "../js/engine.js";
import { SEED } from "../js/data.js";

const g = (player, date, o = {}) => ({ player, team: "T", date, opponent: "X", ha: "H", minutes: 30,
  pts: null, fg3m: null, fg3a: null, reb: null, ast: null, dnp: false, notes: "", verified: true, source: "s", ...o });

test("thresholds", () => assert.deepEqual(THRESHOLDS.team, [110, 115, 120, 125]));

test("hit-rate math", () => {
  const list = [10, 5, 8, 4].map((reb, i) => g("A", `2026-11-0${i + 1}`, { reb }));
  assert.deepEqual(hitRate(list, "reb", 5), { hits: 3, n: 4, pct: 75 });
  assert.deepEqual(hitRate([], "reb", 5), { hits: 0, n: 0, pct: null });
});

test("null exclusion", () => {
  const list = [g("A", "2026-11-01", { reb: 10 }), g("A", "2026-11-02", { reb: null })];
  assert.equal(hitRate(list, "reb", 5).n, 1);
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

test("formatRate", () => {
  assert.equal(formatRate({ hits: 8, n: 10, pct: 80 }), "8/10 (80%)");
  assert.equal(formatRate({ hits: 2, n: 3, pct: 66.67 }), "2/3 (67%)");
  assert.equal(formatRate({ hits: 0, n: 0, pct: null }), "—");
});

test("sampleLabel boundaries", () => {
  const exp = [[0, "No sample"], [1, "Very small sample"], [4, "Very small sample"], [5, "Early sample"], [9, "Early sample"],
    [10, "Developing sample"], [19, "Developing sample"], [20, "Larger sample"]];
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

test("team rows", () => {
  const tg = [["A", 120], ["A", 110], ["A", 125], ["B", 100], ["B", 116]].map(([team, pts], i) =>
    ({ team, date: `2026-11-0${i + 1}`, opponent: "X", ha: "H", pts, oppPts: 100, verified: true, source: "s" }));
  const rows = teamRows(tg, "season");
  assert.equal(rows[0].team, "A");
  assert.equal(rows[0].gp, 3);
  assert.equal(formatRate(rows[0].rates[115]), "2/3 (67%)");
  assert.equal(rows[1].ppg, 108);
  assert.equal(teamRows(tg, 5)[0].rates[110].n, 3);
});

test("consistency", () => {
  const games = [...Array.from({ length: 10 }, (_, i) => g("A", `2026-10-${10 + i}`, { reb: 10 })),
    ...Array.from({ length: 4 }, (_, i) => g("B", `2026-10-${10 + i}`, { reb: 10 }))];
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
