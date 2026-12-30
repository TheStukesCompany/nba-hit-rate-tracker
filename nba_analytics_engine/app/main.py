from __future__ import annotations

import os
import time
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.analytics import compute_hit_rate, rebuild_derived_tables
from app.config import get_settings, redact_secrets
from app.db import get_conn, run_migrations
from app.ingestion import run_ingestion
from app.scheduler import build_scheduler

settings = get_settings()
_CACHE: dict[str, tuple[float, Any]] = {}


def _cache_get(key: str) -> Optional[Any]:
    entry = _CACHE.get(key)
    if not entry:
        return None
    exp, val = entry
    if time.monotonic() > exp:
        _CACHE.pop(key, None)
        return None
    return val


def _cache_set(key: str, val: Any) -> Any:
    _CACHE[key] = (time.monotonic() + settings.cache_ttl_seconds, val)
    return val


def _cache_clear() -> None:
    _CACHE.clear()


def _check_admin(x_admin_token: Optional[str]) -> None:
    if settings.admin_refresh_token and x_admin_token != settings.admin_refresh_token:
        raise HTTPException(status_code=401, detail="Invalid or missing X-Admin-Token header.")


class RefreshRequest(BaseModel):
    season: Optional[int] = None
    start_date: Optional[str] = Field(default=None, description="YYYY-MM-DD")
    end_date: Optional[str] = Field(default=None, description="YYYY-MM-DD")
    sync_rosters: bool = True


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_migrations(settings.database_path)
    scheduler = None
    if os.getenv("DISABLE_SCHEDULER", "0") != "1":
        scheduler = build_scheduler(settings)
        scheduler.start()
    yield
    if scheduler:
        scheduler.shutdown(wait=False)


app = FastAPI(
    title="NBA Analytics Engine",
    description="BALLDONTLIE ALL-STAR postgame analytics, rolling windows, hit rates & leaderboards.",
    version="1.0.0",
    lifespan=lifespan,
)

STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "static")
if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def serve_dashboard():
    index_path = os.path.join(STATIC_DIR, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"service": "NBA Analytics Engine", "docs": "/docs"}


@app.get("/api/health")
def health():
    with get_conn(settings.database_path) as conn:
        last_log = conn.execute(
            "SELECT * FROM ingestion_logs ORDER BY id DESC LIMIT 1"
        ).fetchone()
        counts = {
            "teams": conn.execute("SELECT COUNT(*) FROM teams").fetchone()[0],
            "players": conn.execute("SELECT COUNT(*) FROM players").fetchone()[0],
            "games": conn.execute("SELECT COUNT(*) FROM games").fetchone()[0],
            "final_games": conn.execute("SELECT COUNT(*) FROM games WHERE is_final = 1").fetchone()[0],
            "player_game_stats": conn.execute("SELECT COUNT(*) FROM player_game_stats").fetchone()[0],
            "unknown_participation": conn.execute(
                "SELECT COUNT(*) FROM player_game_stats WHERE participation_status = 'unknown'"
            ).fetchone()[0],
            "leaderboard_snapshots": conn.execute("SELECT COUNT(*) FROM leaderboard_snapshots").fetchone()[0],
            "hit_rate_history": conn.execute("SELECT COUNT(*) FROM hit_rate_history").fetchone()[0],
        }
    return {
        "status": "ok",
        "api_key_configured": bool(settings.bdl_api_key),
        "default_season": settings.default_season,
        "schedule": {
            "timezone": settings.timezone,
            "primary_daily": f"{settings.primary_cron_hour:02d}:{settings.primary_cron_minute:02d}",
            "reconciliation": f"{settings.reconcile_cron_hour:02d}:{settings.reconcile_cron_minute:02d}",
        },
        "counts": counts,
        "last_ingestion": dict(last_log) if last_log else None,
    }


@app.get("/api/leaderboards")
def get_leaderboards(
    category: str = Query("pts", description="pts|fg3m|reb|ast|stl|blk|pra|pr|pa|ra|stocks|team_pts"),
    window: str = Query("l10", pattern="^(l5|l10|season)$"),
    season: Optional[int] = None,
    limit: int = Query(30, ge=1, le=100),
):
    target_season = season or settings.default_season
    cache_key = f"lb:{target_season}:{category}:{window}:{limit}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    with get_conn(settings.database_path) as conn:
        snap = conn.execute(
            """
            SELECT MAX(snapshot_date) AS d
            FROM leaderboard_snapshots
            WHERE season = ? AND category = ? AND window_label = ?
            """,
            (target_season, category, window),
        ).fetchone()
        snap_date = snap["d"] if snap else None
        if not snap_date:
            return _cache_set(cache_key, {
                "season": target_season, "category": category, "window": window,
                "snapshot_date": None, "rows": [],
            })
        rows = conn.execute(
            """
            SELECT rank, entity_type, entity_id, entity_name, team_abbr,
                   value, games_count, trend_5v5
            FROM leaderboard_snapshots
            WHERE season = ? AND category = ? AND window_label = ? AND snapshot_date = ?
            ORDER BY rank ASC
            LIMIT ?
            """,
            (target_season, category, window, snap_date, limit),
        ).fetchall()

    return _cache_set(cache_key, {
        "season": target_season,
        "category": category,
        "window": window,
        "snapshot_date": snap_date,
        "rows": [dict(r) for r in rows],
    })


@app.get("/api/leaderboards/history")
def get_leaderboard_history(
    category: str = Query("pts"),
    window: str = Query("l10", pattern="^(l5|l10|season)$"),
    season: Optional[int] = None,
    entity_id: Optional[int] = None,
):
    target_season = season or settings.default_season
    with get_conn(settings.database_path) as conn:
        if entity_id is not None:
            rows = conn.execute(
                """
                SELECT snapshot_date, rank, entity_name, team_abbr, value, games_count, trend_5v5
                FROM leaderboard_snapshots
                WHERE season = ? AND category = ? AND window_label = ? AND entity_id = ?
                ORDER BY snapshot_date DESC
                LIMIT 60
                """,
                (target_season, category, window, entity_id),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT snapshot_date, rank, entity_id, entity_name, team_abbr, value, games_count
                FROM leaderboard_snapshots
                WHERE season = ? AND category = ? AND window_label = ? AND rank <= 10
                ORDER BY snapshot_date DESC, rank ASC
                LIMIT 100
                """,
                (target_season, category, window),
            ).fetchall()
    return {"season": target_season, "category": category, "window": window, "rows": [dict(r) for r in rows]}


@app.get("/api/players")
def list_players(
    search: str = Query("", max_length=60),
    active_only: bool = False,
    limit: int = Query(50, ge=1, le=200),
):
    q = f"%{search.strip()}%"
    sql = """
        SELECT p.id, p.full_name, p.position, p.is_active, t.abbreviation AS team_abbr
        FROM players p
        LEFT JOIN teams t ON t.id = p.team_id
        WHERE p.full_name LIKE ?
    """
    params: list[Any] = [q]
    if active_only:
        sql += " AND p.is_active = 1"
    sql += " ORDER BY p.full_name ASC LIMIT ?"
    params.append(limit)
    with get_conn(settings.database_path) as conn:
        rows = conn.execute(sql, params).fetchall()
    return {"rows": [dict(r) for r in rows]}


@app.get("/api/players/{player_id}/profile")
def get_player_profile(player_id: int, season: Optional[int] = None):
    target_season = season or settings.default_season
    with get_conn(settings.database_path) as conn:
        player = conn.execute(
            """
            SELECT p.*, t.full_name AS team_name, t.abbreviation AS team_abbr
            FROM players p
            LEFT JOIN teams t ON t.id = p.team_id
            WHERE p.id = ?
            """,
            (player_id,),
        ).fetchone()
        if not player:
            raise HTTPException(status_code=404, detail="Player not found.")

        l10 = conn.execute(
            "SELECT * FROM player_last10 WHERE player_id = ? AND season = ?",
            (player_id, target_season),
        ).fetchone()
        sea = conn.execute(
            "SELECT * FROM player_season_stats WHERE player_id = ? AND season = ?",
            (player_id, target_season),
        ).fetchone()
        logs = conn.execute(
            """
            SELECT pgs.*, t.abbreviation AS team_abbr,
                   g.home_team_id, g.visitor_team_id,
                   ht.abbreviation AS home_abbr, vt.abbreviation AS visitor_abbr
            FROM player_game_stats pgs
            JOIN games g ON g.id = pgs.game_id
            LEFT JOIN teams t ON t.id = pgs.team_id
            LEFT JOIN teams ht ON ht.id = g.home_team_id
            LEFT JOIN teams vt ON vt.id = g.visitor_team_id
            WHERE pgs.player_id = ? AND pgs.season = ?
            ORDER BY pgs.game_date DESC, pgs.game_id DESC
            LIMIT 40
            """,
            (player_id, target_season),
        ).fetchall()

    return {
        "player": dict(player),
        "season": target_season,
        "last10": dict(l10) if l10 else None,
        "season_stats": dict(sea) if sea else None,
        "game_log": [dict(r) for r in logs],
    }


@app.get("/api/hit-rates")
def query_hit_rates(
    stat: str = Query("pts", pattern="^(pts|reb|ast|fg3m|stl|blk|tov|pra|pr|pa|ra|stocks)$"),
    threshold: float = Query(20.0),
    direction: str = Query("over", pattern="^(over|under)$"),
    window: str = Query("l10", pattern="^(l5|l10|season)$"),
    season: Optional[int] = None,
    min_games: int = Query(1, ge=1, le=82),
    limit: int = Query(50, ge=1, le=200),
):
    target_season = season or settings.default_season
    win_n = 5 if window == "l5" else (10 if window == "l10" else None)

    combo_expr = {
        "pra": "(pts + reb + ast)",
        "pr": "(pts + reb)",
        "pa": "(pts + ast)",
        "ra": "(reb + ast)",
        "stocks": "(stl + blk)",
    }
    col_sql = combo_expr.get(stat, stat)

    with get_conn(settings.database_path) as conn:
        rows = conn.execute(
            f"""
            SELECT pgs.player_id, p.full_name, t.abbreviation AS team_abbr,
                   pgs.game_date, {col_sql} AS val
            FROM player_game_stats pgs
            JOIN players p ON p.id = pgs.player_id
            LEFT JOIN teams t ON t.id = pgs.team_id
            WHERE pgs.season = ?
              AND pgs.participation_status = 'played'
              AND pgs.verified = 1
            ORDER BY pgs.player_id, pgs.game_date DESC, pgs.game_id DESC
            """,
            (target_season,),
        ).fetchall()

    by_player: dict[int, dict[str, Any]] = {}
    for r in rows:
        pid = int(r["player_id"])
        entry = by_player.setdefault(pid, {
            "player_id": pid,
            "player_name": r["full_name"],
            "team_abbr": r["team_abbr"],
            "vals": [],
        })
        if win_n is None or len(entry["vals"]) < win_n:
            entry["vals"].append(r["val"])

    results = []
    for entry in by_player.values():
        hr = compute_hit_rate(entry["vals"], threshold, direction)
        if hr["opportunities"] < min_games:
            continue
        results.append({
            "player_id": entry["player_id"],
            "player_name": entry["player_name"],
            "team_abbr": entry["team_abbr"],
            **hr,
        })

    results.sort(key=lambda x: (x["hit_pct"] if x["hit_pct"] is not None else -1, x["opportunities"], x["consecutive_hits"]), reverse=True)
    return {
        "season": target_season,
        "stat": stat,
        "threshold": threshold,
        "direction": direction,
        "window": window,
        "rows": results[:limit],
    }


@app.get("/api/ingestion/logs")
def get_ingestion_logs(limit: int = Query(25, ge=1, le=100)):
    with get_conn(settings.database_path) as conn:
        rows = conn.execute(
            "SELECT * FROM ingestion_logs ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return {"logs": [dict(r) for r in rows]}


@app.post("/api/ingest/daily")
async def trigger_daily_ingestion(
    body: RefreshRequest = RefreshRequest(),
    x_admin_token: Optional[str] = Header(default=None),
):
    _check_admin(x_admin_token)
    try:
        res = await run_ingestion(
            settings,
            job_type="manual_daily",
            season=body.season,
            start_date=body.start_date,
            end_date=body.end_date,
            sync_rosters=body.sync_rosters,
        )
        _cache_clear()
        return res
    except Exception as exc:
        raise HTTPException(status_code=500, detail=redact_secrets(str(exc), settings.bdl_api_key))


@app.post("/api/ingest/backfill")
async def trigger_historical_backfill(
    body: RefreshRequest,
    x_admin_token: Optional[str] = Header(default=None),
):
    _check_admin(x_admin_token)
    if not body.start_date or not body.end_date:
        raise HTTPException(status_code=400, detail="start_date and end_date (YYYY-MM-DD) are required for backfill.")
    try:
        res = await run_ingestion(
            settings,
            job_type="manual_backfill",
            season=body.season,
            start_date=body.start_date,
            end_date=body.end_date,
            sync_rosters=body.sync_rosters,
        )
        _cache_clear()
        return res
    except Exception as exc:
        raise HTTPException(status_code=500, detail=redact_secrets(str(exc), settings.bdl_api_key))


@app.post("/api/recompute")
def trigger_recompute(
    season: Optional[int] = None,
    x_admin_token: Optional[str] = Header(default=None),
):
    _check_admin(x_admin_token)
    target = season or settings.default_season
    counts = rebuild_derived_tables(settings.database_path, target)
    _cache_clear()
    return {"status": "ok", "season": target, "derived": counts}
