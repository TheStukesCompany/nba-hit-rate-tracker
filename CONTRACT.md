# Shared contract (static site, vanilla JS ES modules, no build step, no frameworks)

Files:
- `index.html`, `styles.css`, `js/app.js` (UI agent)
- `js/engine.js`, `js/data.js`, `tests/engine.test.mjs` (engine agent)

## Data shape (js/data.js exports `SEED`)
```js
{
  playerGames: [ { player, team, date:"YYYY-MM-DD", opponent, ha:"H"|"A", minutes:number|null,
                   pts:number|null, fg3m:number|null, fg3a:number|null, reb:number|null, ast:number|null,
                   dnp:boolean, notes:string, verified:boolean, source:string } ],
  teamGames:   [ { team, date, opponent, ha, pts:number, oppPts:number, verified, source } ],
  slate:       [ { game, player, team, status:"available"|"probable"|"questionable"|"doubtful"|"out", notes } ]
}
```
Seed ONLY the doc's Nov-2-2026 rebound snapshot (rebounds only, other stats null, dates null-safe: use synthetic order index via date "unknown-N"? -> use dates "2026-11-02","2026-11-01",... descending, verified:false, source:"Prior snapshot – unverified"). No invented points/assists. Team games and slate empty.

## engine.js exports
- `THRESHOLDS = { pts:[20,25,30], fg3m:[1,2,3,4], reb:[5,8,10,12,15], ast:[3,5,7,10], team:[110,115,120,125] }`
- `appearances(games, player)` -> non-DNP games for player, newest first.
- `windowGames(list, w)` w in 5|10|20|"season" -> slice (season = all).
- `hitRate(list, stat, T)` -> `{hits, n, pct}` ; excludes games where stat is null from n; pct null if n=0.
- `formatRate(r)` -> `"8/10 (80%)"` or `"—"` (n=0). Never percentage alone.
- `sampleLabel(n)` -> "Very small sample"(1-4) | "Early sample"(5-9) | "Developing sample"(10-19) | "Larger sample"(20+) | "No sample".
- `playerRows(games, window)` -> per player `{player, team, gp, rates:{ "pts_20":{...}, ... }, avg:{pts,fg3m,reb,ast,fg3pct}, unverified:boolean}`.
- `teamRows(teamGames, window)` -> `{team, gp, rates:{110:..,115:..,..}, ppg}` sorted by ppg desc.
- `parseCSV(text, kind)` kind "player"|"team" -> array of records (header row = field names above); validates, returns `{records, errors}`.
- `consistency(games, stat, T, minN=10)` -> ranked list of `{player, rate}` with n>=minN, sorted by pct then n.
