import asyncio
import json
import os
import sys

import httpx
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from app.analytics import compute_hit_rate, rebuild_derived_tables
from app.bdl_client import BDLClient, BDLClientError
from app.config import Settings, redact_secrets
from app.db import get_conn, run_migrations
from app.ingestion import (
    classify_participation,
    parse_minutes,
    run_ingestion,
    upsert_games,
    upsert_player_stats,
    upsert_players,
    upsert_teams,
)


def _settings(db_path: str, api_key: str = "test_secret_key_12345") -> Settings:
    return Settings(
        bdl_api_key=api_key,
        bdl_base_url="https://api.balldontlie.io/v1",
        database_path=db_path,
        api_min_interval_seconds=0.0,
        api_max_retries=2,
        api_timeout_seconds=5.0,
        default_season=2026,
        admin_refresh_token="",
        timezone="America/New_York",
        primary_cron_hour=2,
        primary_cron_minute=30,
        reconcile_cron_hour=6,
        reconcile_cron_minute=0,
        cache_ttl_seconds=1,
    )


def _sample_fixtures():
    teams = [
        {"id": 1, "conference": "East", "division": "Atlantic", "city": "Boston", "name": "Celtics", "full_name": "Boston Celtics", "abbreviation": "BOS"},
        {"id": 2, "conference": "West", "division": "Northwest", "city": "Denver", "name": "Nuggets", "full_name": "Denver Nuggets", "abbreviation": "DEN"},
    ]
    players = [
        {"id": 100, "first_name": "Nikola", "last_name": "Jokic", "position": "C", "team": teams[1]},
        {"id": 200, "first_name": "Jayson", "last_name": "Tatum", "position": "F", "team": teams[0]},
    ]
    # 11 games: 10 Final + 1 Scheduled (must NOT be processed into stats)
    games = []
    stats = []
    pts_seq = [30, 28, 25, 22, 20, 18, 16, 14, 12, 10]  # newest-first order when sorted desc
    for i in range(10):
        gid = 1000 + i
        day = f"2026-12-{10 + i:02d}"
        g = {
            "id": gid, "date": day, "season": 2026, "status": "Final",
            "period": 4, "time": "Final", "postseason": False,
            "home_team": teams[1], "visitor_team": teams[0],
            "home_team_score": 115 + (i % 5), "visitor_team_score": 108,
        }
        games.append(g)
        stats.append({
            "id": 5000 + i, "game": g, "player": players[0], "team": teams[1],
            "min": "34:30", "pts": pts_seq[9 - i], "reb": 12, "ast": 8,
            "fg3m": 2, "fg3a": 4, "fg3_pct": 0.5,
            "fgm": 9, "fga": 16, "fg_pct": 0.562,
            "ftm": 4, "fta": 5, "ft_pct": 0.8,
            "oreb": 3, "dreb": 9, "stl": 2, "blk": 1, "turnover": 3,
            "pf": 2, "plus_minus": 9,
        })
    # Scheduled game (not Final)
    games.append({
        "id": 2000, "date": "2026-12-30", "season": 2026, "status": "7:30 PM ET",
        "home_team": teams[1], "visitor_team": teams[0], "home_team_score": 0, "visitor_team_score": 0,
    })
    # Unknown participation game (missing minutes)
    games.append({
        "id": 1999, "date": "2026-12-01", "season": 2026, "status": "Final",
        "home_team": teams[1], "visitor_team": teams[0], "home_team_score": 112, "visitor_team_score": 104,
    })
    stats.append({
        "id": 9999, "game": games[-1], "player": players[0], "team": teams[1],
        "min": None, "pts": None, "reb": None, "ast": None,
    })
    # DNP game (00:00)
    games.append({
        "id": 1998, "date": "2026-11-30", "season": 2026, "status": "Final",
        "home_team": teams[1], "visitor_team": teams[0], "home_team_score": 101, "visitor_team_score": 105,
    })
    stats.append({
        "id": 9998, "game": games[-1], "player": players[0], "team": teams[1],
        "min": "00:00", "pts": 0, "reb": 0, "ast": 0,
    })
    return teams, players, games, stats


def test_secret_redaction():
    msg = "Failed request with Authorization: my_super_secret and key=my_super_secret"
    out = redact_secrets(msg, "my_super_secret")
    assert "my_super_secret" not in out


def test_participation_and_minutes():
    assert parse_minutes("34:30") == 34.5
    assert parse_minutes(None) is None
    assert classify_participation("12:00", {}) == "played"
    assert classify_participation("00:00", {}) == "dnp"
    assert classify_participation(None, {}) == "unknown"


def test_hit_rate_and_streak():
    hr = compute_hit_rate([25, 22, 18, 30, 10], 20, "over")
    assert hr["hits"] == 3
    assert hr["opportunities"] == 5
    assert hr["hit_pct"] == 60.0
    assert hr["consecutive_hits"] == 2
    assert hr["formatted"] == "3/5 (60%)"

    empty = compute_hit_rate([None, None], 20, "over")
    assert empty["opportunities"] == 0
    assert empty["hit_pct"] is None
    assert empty["formatted"] == "—"


def test_migrations_and_analytics_end_to_end(tmp_path):
    db_path = str(tmp_path / "test.sqlite")
    applied = run_migrations(db_path)
    assert "1_initial_schema" in applied
    # Idempotent second run
    assert run_migrations(db_path) == []

    teams, players, games, stats = _sample_fixtures()
    # Add historical franchise sharing BOS abbreviation (real BALLDONTLIE /v1/teams behavior)
    teams.append({"id": 99, "conference": "East", "division": "Atlantic", "city": "Boston", "name": "Old Celtics", "full_name": "Boston Celtics (Historic)", "abbreviation": "BOS"})
    upsert_teams(db_path, teams)
    upsert_players(db_path, players, is_active=1)
    g_count, final_ids = upsert_games(db_path, games)
    assert g_count == len(games)
    assert 2000 not in final_ids  # scheduled game excluded

    # Duplicate ingestion must not create duplicate rows
    upsert_player_stats(db_path, stats, set(final_ids))
    upsert_player_stats(db_path, stats, set(final_ids))

    counts = rebuild_derived_tables(db_path, season=2026, snapshot_date="2026-12-20")
    assert counts["player_last10"] == 1
    assert counts["player_season_stats"] == 1
    assert counts["leaderboard_snapshots"] > 0
    assert counts["hit_rate_history"] > 0

    with get_conn(db_path) as conn:
        n_pgs = conn.execute("SELECT COUNT(*) FROM player_game_stats").fetchone()[0]
        assert n_pgs == 12  # 10 played + 1 unknown + 1 dnp (no duplicates)

        l10 = conn.execute("SELECT * FROM player_last10 WHERE player_id = 100").fetchone()
        assert l10["pts_l5"] == 25.0  # mean([30,28,25,22,20])
        assert l10["pts_l10"] == 19.5  # mean([30,28,25,22,20,18,16,14,12,10])
        assert l10["pts_min"] == 10.0
        assert l10["pts_max"] == 30.0
        assert l10["pts_trend_5v5"] == 11.0  # 25.0 - 14.0

        sea = conn.execute("SELECT * FROM player_season_stats WHERE player_id = 100").fetchone()
        assert sea["games_played"] == 10  # DNP & unknown excluded
        assert sea["dnp_count"] == 1
        assert sea["unknown_count"] == 1


def test_bdl_client_pagination_and_goat_guard(tmp_path):
    settings = _settings(str(tmp_path / "client.sqlite"))
    teams, _, _, _ = _sample_fixtures()

    pages_seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        pages_seen.append(request.url.params.get("cursor"))
        if request.url.path == "/v1/teams":
            return httpx.Response(200, json={"data": teams})
        if request.url.path == "/v1/players/active":
            if request.url.params.get("cursor") is None:
                return httpx.Response(200, json={"data": [{"id": 1, "first_name": "A", "last_name": "B"}], "meta": {"next_cursor": 2}})
            return httpx.Response(200, json={"data": [{"id": 2, "first_name": "C", "last_name": "D"}], "meta": {"next_cursor": None}})
        return httpx.Response(404)

    async def _run():
        client = BDLClient(settings, transport=httpx.MockTransport(handler))
        active = await client.get_active_players()
        assert len(active) == 2
        with pytest.raises(BDLClientError):
            await client._get_json("/odds", {})

    asyncio.run(_run())


def test_full_ingestion_recovery_logging(tmp_path):
    db_path = str(tmp_path / "ing.sqlite")
    run_migrations(db_path)
    settings = _settings(db_path)
    teams, players, games, stats = _sample_fixtures()

    def ok_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/v1/teams":
            return httpx.Response(200, json={"data": teams})
        if path == "/v1/players/active":
            return httpx.Response(200, json={"data": players, "meta": {}})
        if path == "/v1/games":
            return httpx.Response(200, json={"data": games, "meta": {}})
        if path == "/v1/stats":
            return httpx.Response(200, json={"data": stats, "meta": {}})
        return httpx.Response(404)

    def fail_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "server boom"})

    async def _run():
        res_ok = await run_ingestion(
            settings,
            job_type="daily",
            start_date="2026-11-30",
            end_date="2026-12-30",
            client=BDLClient(settings, transport=httpx.MockTransport(ok_handler)),
        )
        assert res_ok["status"] == "success"
        assert res_ok["teams_upserted"] == 2
        assert res_ok["stats_upserted"] == 12

        res_fail = await run_ingestion(
            settings,
            job_type="daily",
            client=BDLClient(settings, transport=httpx.MockTransport(fail_handler)),
        )
        assert res_fail["status"] == "failed"
        assert "test_secret_key_12345" not in (res_fail.get("error") or "")

    asyncio.run(_run())
