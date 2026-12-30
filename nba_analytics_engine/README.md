# NBA Analytics Engine

Self-contained postgame NBA statistics collection, storage, analytics, and leaderboard engine built on **Python + FastAPI + SQLite + Pandas + APScheduler** using the **BALLDONTLIE ALL-STAR (\$9.99/mo)** API.

> Strictly uses ALL-STAR v1 endpoints only: `GET /v1/teams`, `/v1/players`, `/v1/players/active`, `/v1/games`, and `/v1/stats`. No GOAT-only endpoints are called.

## Features

- **All 17 required categories:** `PTS`, `REB`, `AST`, `FG3M`, `FGM`, `FGA`, `FG%`, `FTM`, `FTA`, `FT%`, `OREB`, `DREB`, `STL`, `BLK`, `TOV`, `MIN`, `PLUS_MINUS` + combined stats (`PRA`, `PR`, `PA`, `RA`, `STOCKS`).
- **Rolling windows & statistics:** Last-5, Last-10, Season averages, median, standard deviation, min/max, 5-game trend vs. previous 5 games, configurable hit rates (`hits/opportunities (pct%)`), and consecutive hit streaks.
- **Data integrity:** Only finalized games (`status == 'Final'`) and eligible, verified appearances (`participation_status == 'played'`) enter hit-rate denominators. Unknown participation is preserved and never fabricated.
- **Automated Scheduling (`America/New_York`):**
  - Primary ingestion: **2:30 AM ET**
  - Reconciliation: **6:00 AM ET**
- **12-Section Dashboard:** Points, Three-Pointers, Rebounds, Assists, Team Points, Steals, Blocks, Combined Stats, Player Profiles, Hit-Rate Analytics, Historical Comparisons, and Data Ingestion Health.

## Installation

```bash
cd nba_analytics_engine
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Edit .env and add your BALLDONTLIE_API_KEY
```

## Run Server

```bash
uvicorn app.main:app --reload --port 8080
```

Open `http://127.0.0.1:8080` for the dashboard, or `http://127.0.0.1:8080/docs` for the OpenAPI/Swagger explorer.

## Key API Endpoints

- `GET /api/health` — Counts, schedule, last ingestion run.
- `GET /api/leaderboards?category=pts&window=l10` — Player & `team_pts` leaderboards (`l5`, `l10`, `season`).
- `GET /api/leaderboards/history?category=pts&window=l10` — Historical leaderboard snapshots.
- `GET /api/players?search=...` & `GET /api/players/{id}/profile` — Player profiles & game logs.
- `GET /api/hit-rates?stat=pts&threshold=20&direction=over&window=l10&min_games=5` — Configurable hit-rate queries.
- `GET /api/ingestion/logs` — Ingestion run health & redacted errors.
- `POST /api/ingest/daily` — Manual daily refresh (`X-Admin-Token` if `ADMIN_REFRESH_TOKEN` is set).
- `POST /api/ingest/backfill` — Historical date-range refresh (`start_date`, `end_date`).
- `POST /api/recompute` — Rebuild derived tables & snapshots from stored SQLite data.

## Testing

```bash
pytest -v
```
