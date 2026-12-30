from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from app.analytics import rebuild_derived_tables
from app.bdl_client import BDLClient
from app.config import Settings, redact_secrets
from app.db import get_conn


def parse_minutes(min_val: Any) -> Optional[float]:
    if min_val is None:
        return None
    s = str(min_val).strip()
    if not s or s == "--":
        return None
    if ":" in s:
        parts = s.split(":")
        try:
            return round(int(parts[0]) + int(parts[1]) / 60.0, 2)
        except (ValueError, IndexError):
            return None
    try:
        return round(float(s), 2)
    except ValueError:
        return None


def classify_participation(min_val: Any, stat_row: dict[str, Any]) -> str:
    """Never fabricate participation status; preserve unknown when ambiguous."""
    minutes = parse_minutes(min_val)
    if minutes is not None:
        return "played" if minutes > 0 else "dnp"

    # If min string is explicitly "0" or "00:00", treat as DNP
    if min_val is not None and str(min_val).strip() in ("0", "00", "0:00", "00:00"):
        return "dnp"

    # If numeric box stats are present with non-zero activity despite missing minutes, mark unknown
    return "unknown"


def _int_or_none(val: Any) -> Optional[int]:
    if val is None or val == "":
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


def _float_or_none(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def upsert_teams(db_path: str, teams: list[dict[str, Any]]) -> int:
    if not teams:
        return 0
    rows = [
        (
            int(t["id"]),
            t.get("conference"),
            t.get("division"),
            t.get("city"),
            t.get("name") or t.get("full_name") or "",
            t.get("full_name") or t.get("name") or "",
            (t.get("abbreviation") or "").upper(),
        )
        for t in teams
        if t.get("id") is not None and t.get("abbreviation")
    ]
    with get_conn(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO teams (id, conference, division, city, name, full_name, abbreviation, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                conference=excluded.conference, division=excluded.division,
                city=excluded.city, name=excluded.name,
                full_name=excluded.full_name, abbreviation=excluded.abbreviation,
                updated_at=datetime('now')
            """,
            rows,
        )
    return len(rows)


def upsert_players(db_path: str, players: list[dict[str, Any]], is_active: Optional[int] = None) -> int:
    if not players:
        return 0
    rows = []
    for p in players:
        if p.get("id") is None:
            continue
        team = p.get("team") or {}
        first = p.get("first_name") or ""
        last = p.get("last_name") or ""
        rows.append((
            int(p["id"]),
            first,
            last,
            f"{first} {last}".strip(),
            p.get("position"),
            p.get("height"),
            p.get("weight"),
            p.get("jersey_number"),
            p.get("college"),
            p.get("country"),
            _int_or_none(p.get("draft_year")),
            _int_or_none(p.get("draft_round")),
            _int_or_none(p.get("draft_number")),
            _int_or_none(team.get("id")) if isinstance(team, dict) else None,
            is_active,
        ))
    with get_conn(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO players (
                id, first_name, last_name, full_name, position, height, weight,
                jersey_number, college, country, draft_year, draft_round, draft_number,
                team_id, is_active, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                first_name=excluded.first_name, last_name=excluded.last_name,
                full_name=excluded.full_name, position=excluded.position,
                height=excluded.height, weight=excluded.weight,
                jersey_number=excluded.jersey_number, college=excluded.college,
                country=excluded.country, draft_year=excluded.draft_year,
                draft_round=excluded.draft_round, draft_number=excluded.draft_number,
                team_id=COALESCE(excluded.team_id, players.team_id),
                is_active=COALESCE(excluded.is_active, players.is_active),
                updated_at=datetime('now')
            """,
            rows,
        )
    return len(rows)


def upsert_games(db_path: str, games: list[dict[str, Any]]) -> tuple[int, list[int]]:
    """Upsert games and return (count_upserted, finalized_game_ids)."""
    if not games:
        return 0, []
    rows = []
    final_ids: list[int] = []
    for g in games:
        if g.get("id") is None:
            continue
        status = str(g.get("status") or "").strip()
        is_final = 1 if status.lower() == "final" else 0
        gid = int(g["id"])
        if is_final:
            final_ids.append(gid)
        home = g.get("home_team") or {}
        visitor = g.get("visitor_team") or {}
        rows.append((
            gid,
            str(g.get("date") or "")[:10],
            int(g.get("season") or 0),
            status,
            _int_or_none(g.get("period")),
            g.get("time"),
            1 if g.get("postseason") else 0,
            _int_or_none(home.get("id")) if isinstance(home, dict) else None,
            _int_or_none(visitor.get("id")) if isinstance(visitor, dict) else None,
            _int_or_none(g.get("home_team_score")),
            _int_or_none(g.get("visitor_team_score")),
            is_final,
        ))
    with get_conn(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO games (
                id, date, season, status, period, time, postseason,
                home_team_id, visitor_team_id, home_team_score, visitor_team_score,
                is_final, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(id) DO UPDATE SET
                date=excluded.date, season=excluded.season, status=excluded.status,
                period=excluded.period, time=excluded.time, postseason=excluded.postseason,
                home_team_id=excluded.home_team_id, visitor_team_id=excluded.visitor_team_id,
                home_team_score=excluded.home_team_score, visitor_team_score=excluded.visitor_team_score,
                is_final=excluded.is_final, updated_at=datetime('now')
            """,
            rows,
        )
    return len(rows), final_ids


def upsert_player_stats(db_path: str, stats: list[dict[str, Any]], finalized_game_ids: set[int]) -> int:
    """Upsert player_game_stats ONLY for finalized games."""
    if not stats or not finalized_game_ids:
        return 0
    rows = []
    players_seen: dict[int, dict[str, Any]] = {}
    for s in stats:
        game = s.get("game") or {}
        player = s.get("player") or {}
        team = s.get("team") or {}
        gid = _int_or_none(game.get("id"))
        pid = _int_or_none(player.get("id"))
        sid = _int_or_none(s.get("id"))
        if gid is None or pid is None or sid is None:
            continue
        if gid not in finalized_game_ids:
            continue
        if pid not in players_seen:
            p_copy = dict(player)
            if team and not p_copy.get("team"):
                p_copy["team"] = team
            players_seen[pid] = p_copy

        min_raw = s.get("min")
        minutes = parse_minutes(min_raw)
        participation = classify_participation(min_raw, s)

        rows.append((
            sid,
            pid,
            gid,
            _int_or_none(team.get("id")),
            _int_or_none(game.get("season")) or 0,
            str(game.get("date") or "")[:10],
            str(min_raw) if min_raw is not None else None,
            minutes,
            _int_or_none(s.get("pts")),
            _int_or_none(s.get("reb")),
            _int_or_none(s.get("ast")),
            _int_or_none(s.get("fg3m")),
            _int_or_none(s.get("fg3a")),
            _float_or_none(s.get("fg3_pct")),
            _int_or_none(s.get("fgm")),
            _int_or_none(s.get("fga")),
            _float_or_none(s.get("fg_pct")),
            _int_or_none(s.get("ftm")),
            _int_or_none(s.get("fta")),
            _float_or_none(s.get("ft_pct")),
            _int_or_none(s.get("oreb")),
            _int_or_none(s.get("dreb")),
            _int_or_none(s.get("stl")),
            _int_or_none(s.get("blk")),
            _int_or_none(s.get("turnover")),
            _int_or_none(s.get("pf")),
            _int_or_none(s.get("plus_minus")),
            participation,
            1,
            "BALLDONTLIE",
        ))

    if players_seen:
        upsert_players(db_path, list(players_seen.values()))

    if not rows:
        return 0

    with get_conn(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO player_game_stats (
                id, player_id, game_id, team_id, season, game_date,
                min_str, minutes, pts, reb, ast, fg3m, fg3a, fg3_pct,
                fgm, fga, fg_pct, ftm, fta, ft_pct, oreb, dreb,
                stl, blk, tov, pf, plus_minus, participation_status,
                verified, source, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, ?, ?, ?, datetime('now')
            )
            ON CONFLICT(player_id, game_id) DO UPDATE SET
                id=excluded.id, team_id=excluded.team_id, season=excluded.season,
                game_date=excluded.game_date, min_str=excluded.min_str, minutes=excluded.minutes,
                pts=excluded.pts, reb=excluded.reb, ast=excluded.ast,
                fg3m=excluded.fg3m, fg3a=excluded.fg3a, fg3_pct=excluded.fg3_pct,
                fgm=excluded.fgm, fga=excluded.fga, fg_pct=excluded.fg_pct,
                ftm=excluded.ftm, fta=excluded.fta, ft_pct=excluded.ft_pct,
                oreb=excluded.oreb, dreb=excluded.dreb,
                stl=excluded.stl, blk=excluded.blk, tov=excluded.tov,
                pf=excluded.pf, plus_minus=excluded.plus_minus,
                participation_status=excluded.participation_status,
                verified=excluded.verified, source=excluded.source,
                updated_at=datetime('now')
            """,
            rows,
        )
    return len(rows)


def _start_log(db_path: str, job_type: str, season: int, start_date: str, end_date: str) -> int:
    now = datetime.now(timezone.utc).isoformat()
    with get_conn(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO ingestion_logs (job_type, status, started_at, season, start_date, end_date)
            VALUES (?, 'running', ?, ?, ?, ?)
            """,
            (job_type, now, season, start_date, end_date),
        )
        return int(cur.lastrowid)


def _finish_log(
    db_path: str,
    log_id: int,
    status: str,
    teams_n: int = 0,
    players_n: int = 0,
    games_n: int = 0,
    stats_n: int = 0,
    snaps_n: int = 0,
    retries: int = 0,
    error_message: Optional[str] = None,
) -> None:
    now = datetime.now(timezone.utc).isoformat()
    with get_conn(db_path) as conn:
        conn.execute(
            """
            UPDATE ingestion_logs SET
                status=?, finished_at=?, teams_upserted=?, players_upserted=?,
                games_upserted=?, stats_upserted=?, snapshots_created=?,
                retries=?, error_message=?
            WHERE id=?
            """,
            (status, now, teams_n, players_n, games_n, stats_n, snaps_n, retries, error_message, log_id),
        )


async def run_ingestion(
    settings: Settings,
    job_type: str = "daily",
    season: Optional[int] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    sync_rosters: bool = True,
    client: Optional[BDLClient] = None,
) -> dict[str, Any]:
    target_season = season or settings.default_season
    today = datetime.now(timezone.utc).date()
    end_d = end_date or today.isoformat()
    start_d = start_date or (today - timedelta(days=2)).isoformat()

    log_id = _start_log(settings.database_path, job_type, target_season, start_d, end_d)
    bdl = client or BDLClient(settings)

    teams_n = players_n = games_n = stats_n = snaps_n = 0
    try:
        teams = await bdl.get_teams()
        teams_n = upsert_teams(settings.database_path, teams)

        warnings: list[str] = []
        if sync_rosters:
            try:
                active_players = await bdl.get_active_players()
                players_n = upsert_players(settings.database_path, active_players, is_active=1)
            except Exception as roster_exc:
                safe_r_err = redact_secrets(str(roster_exc), settings.bdl_api_key)
                warnings.append(f"Active roster sync skipped ({safe_r_err}); verify BALLDONTLIE ALL-STAR tier if needed.")
                try:
                    fallback_players = await bdl.get_players(max_pages=5)
                    players_n = upsert_players(settings.database_path, fallback_players, is_active=None)
                except Exception:
                    pass

        games = await bdl.get_games(start_date=start_d, end_date=end_d, seasons=[target_season])
        games_n, final_ids = upsert_games(settings.database_path, games)

        final_set = set(final_ids)
        if final_ids:
            # Fetch stats in chunks of 25 game_ids to keep URLs tidy
            for i in range(0, len(final_ids), 25):
                chunk = final_ids[i:i + 25]
                chunk_stats = await bdl.get_stats(game_ids=chunk)
                stats_n += upsert_player_stats(settings.database_path, chunk_stats, final_set)

        derived = rebuild_derived_tables(settings.database_path, target_season, snapshot_date=end_d)
        snaps_n = derived["leaderboard_snapshots"] + derived["hit_rate_history"]

        final_status = "partial" if warnings else "success"
        warn_msg = "; ".join(warnings) if warnings else None
        _finish_log(
            settings.database_path, log_id, final_status,
            teams_n, players_n, games_n, stats_n, snaps_n, bdl.retry_count, warn_msg,
        )
        return {
            "log_id": log_id,
            "status": final_status,
            "job_type": job_type,
            "season": target_season,
            "start_date": start_d,
            "end_date": end_d,
            "teams_upserted": teams_n,
            "players_upserted": players_n,
            "games_upserted": games_n,
            "stats_upserted": stats_n,
            "derived": derived,
            "retries": bdl.retry_count,
            "warnings": warnings,
        }
    except Exception as exc:
        safe_err = redact_secrets(str(exc), settings.bdl_api_key)
        _finish_log(
            settings.database_path, log_id, "failed",
            teams_n, players_n, games_n, stats_n, snaps_n, bdl.retry_count, safe_err,
        )
        return {
            "log_id": log_id,
            "status": "failed",
            "job_type": job_type,
            "error": safe_err,
            "retries": bdl.retry_count,
        }
