# NBA Hit-Rate Tracker

Static vanilla-JS site (ES modules, no build). Historical hit rates are **research indicators, not predictions**.

## Run
```
cd "Sports Prop"
python3 -m http.server 8000
```
Open http://localhost:8000 (ES modules require a server, not `file://`).

Tests: `node tests/engine.test.mjs`

## Tabs
Player Master Table · Game Log · Team Scoring · Tonight's Slate · Consistency · Import · Data Quality

## CSV import formats
Header row required. Imported data is stored in browser `localStorage`; rows with the same player/team + date replace earlier rows. Use "Clear imported data" to reset.

**Player games**
```
player,team,date,opponent,ha,minutes,pts,fg3m,fg3a,reb,ast,dnp,notes,verified,source
Example Player,BOS,2026-11-08,NYK,H,34,27,3,8,6,5,false,,true,nba.com box score
```
- `date` YYYY-MM-DD; `ha` H or A; blank stats = unavailable (excluded from that stat's denominator); `dnp` true/false.

**Team games** (final scores)
```
team,date,opponent,ha,pts,oppPts,verified,source
BOS,2026-11-08,NYK,H,118,110,true,nba.com
```

## Files
`index.html`, `styles.css`, `js/app.js` (UI) · `js/engine.js`, `js/data.js`, `tests/engine.test.mjs` (engine)
