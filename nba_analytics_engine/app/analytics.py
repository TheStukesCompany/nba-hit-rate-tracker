from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Any, Optional

import pandas as pd

from app.db import get_conn

CORE_STATS = [
    "pts", "reb", "ast", "fg3m", "fgm", "fga", "fg_pct",
    "ftm", "fta", "ft_pct", "oreb", "dreb", "stl", "blk",
    "tov", "minutes", "plus_minus",
]
COMBO_STATS = ["pra", "pr", "pa", "ra", "stocks"]
ALL_STATS = CORE_STATS + COMBO_STATS

DEFAULT_HIT_RATE_THRESHOLDS: dict[str, list[float]] = {
    "pts": [15, 20, 25, 30],
    "reb": [5, 8, 10, 12],
    "ast": [3, 5, 7, 10],
    "fg3m": [1, 2, 3, 4],
    "stl": [1, 2],
    "blk": [1, 2],
    "pra": [25, 30, 35, 40],
}

LEADERBOARD_CATEGORIES = [
    "pts", "fg3m", "reb", "ast", "stl", "blk", "pra", "pr", "pa", "ra", "stocks",
]


def _clean_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return None if (math.isnan(f) or math.isinf(f)) else round(f, 3)


def _series_stats(series: pd.Series) -> dict[str, Optional[float]]:
    s = pd.to_numeric(series, errors="coerce").dropna()
    if s.empty:
        return {"avg": None, "median": None, "std": None, "min": None, "max": None}
    return {
        "avg": _clean_float(s.mean()),
        "median": _clean_float(s.median()),
        "std": _clean_float(s.std(ddof=0)) if len(s) >= 2 else 0.0,
        "min": _clean_float(s.min()),
        "max": _clean_float(s.max()),
    }


def _trend_5v5(series_desc: pd.Series) -> Optional[float]:
    """Difference between mean of most recent 5 games and previous 5 games."""
    s = pd.to_numeric(series_desc, errors="coerce").dropna()
    if len(s) < 10:
        return None
    recent_5 = s.iloc[:5].mean()
    prev_5 = s.iloc[5:10].mean()
    return _clean_float(recent_5 - prev_5)


def compute_hit_rate(
    values_desc: list[Optional[float]],
    threshold: float,
    direction: str = "over",
) -> dict[str, Any]:
    """Compute hit rate strictly from non-null eligible values (newest first)."""
    eligible = [v for v in values_desc if v is not None and not (isinstance(v, float) and math.isnan(v))]
    n = len(eligible)
    if n == 0:
        return {
            "hits": 0,
            "opportunities": 0,
            "hit_pct": None,
            "consecutive_hits": 0,
            "formatted": "—",
        }

    is_under = direction.lower() == "under"

    def _is_hit(val: float) -> bool:
        if is_under:
            return val <= threshold if float(threshold).is_integer() else val < threshold
        return val >= threshold

    hits = sum(1 for v in eligible if _is_hit(v))
    streak = 0
    for v in eligible:
        if _is_hit(v):
            streak += 1
        else:
            break
    pct = round((hits / n) * 100.0, 1)
    return {
        "hits": hits,
        "opportunities": n,
        "hit_pct": pct,
        "consecutive_hits": streak,
        "formatted": f"{hits}/{n} ({round(pct)}%)",
    }


def _add_combo_columns(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    for col in CORE_STATS:
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce")
        else:
            df[col] = pd.NA

    def _sum_strict(cols: list[str]) -> pd.Series:
        sub = df[cols].apply(pd.to_numeric, errors="coerce")
        return sub.sum(axis=1, skipna=False)

    df["pra"] = _sum_strict(["pts", "reb", "ast"])
    df["pr"] = _sum_strict(["pts", "reb"])
    df["pa"] = _sum_strict(["pts", "ast"])
    df["ra"] = _sum_strict(["reb", "ast"])
    df["stocks"] = _sum_strict(["stl", "blk"])
    return df


def rebuild_derived_tables(
    db_path: str,
    season: int,
    snapshot_date: Optional[str] = None,
) -> dict[str, int]:
    """Rebuild team_game_stats, player_last10, player_season_stats, hit_rate_history, and leaderboard_snapshots."""
    snap_date = snapshot_date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    counts = {
        "team_game_stats": 0,
        "player_last10": 0,
        "player_season_stats": 0,
        "hit_rate_history": 0,
        "leaderboard_snapshots": 0,
    }

    with get_conn(db_path) as conn:
        # 1. Rebuild team_game_stats from finalized games + aggregated player_game_stats
        games_df = pd.read_sql_query(
            """
            SELECT id AS game_id, date AS game_date, season,
                   home_team_id, visitor_team_id,
                   home_team_score, visitor_team_score
            FROM games
            WHERE season = ? AND is_final = 1
            """,
            conn,
            params=(season,),
        )
        raw_stats_df = pd.read_sql_query(
            """
            SELECT pgs.*, p.full_name, t.abbreviation AS team_abbr
            FROM player_game_stats pgs
            JOIN players p ON p.id = pgs.player_id
            LEFT JOIN teams t ON t.id = pgs.team_id
            WHERE pgs.season = ?
            ORDER BY pgs.game_date DESC, pgs.game_id DESC
            """,
            conn,
            params=(season,),
        )

        # Team game rows (never infer scoring hit rates from averages)
        team_rows: list[tuple[Any, ...]] = []
        agg_by_team_game: dict[tuple[int, int], dict[str, Any]] = {}
        if not raw_stats_df.empty:
            played_for_team = raw_stats_df[raw_stats_df["participation_status"] == "played"]
            if not played_for_team.empty:
                grouped = played_for_team.groupby(["team_id", "game_id"], as_index=False)[
                    ["fg3m", "reb", "ast", "stl", "blk", "tov"]
                ].sum(min_count=1)
                for rec in grouped.to_dict(orient="records"):
                    agg_by_team_game[(int(rec["team_id"]), int(rec["game_id"]))] = rec

        for g in games_df.to_dict(orient="records"):
            gid = int(g["game_id"])
            h_id = g["home_team_id"]
            v_id = g["visitor_team_id"]
            h_pts = g["home_team_score"]
            v_pts = g["visitor_team_score"]
            if h_id is not None and h_pts is not None and v_pts is not None:
                ha = agg_by_team_game.get((int(h_id), gid), {})
                team_rows.append((
                    int(h_id), gid, season, g["game_date"], int(v_id) if v_id else None, 1,
                    int(h_pts), int(v_pts),
                    _clean_float(ha.get("fg3m")), _clean_float(ha.get("reb")), _clean_float(ha.get("ast")),
                    _clean_float(ha.get("stl")), _clean_float(ha.get("blk")), _clean_float(ha.get("tov")),
                    1 if int(h_pts) > int(v_pts) else 0,
                ))
            if v_id is not None and h_pts is not None and v_pts is not None:
                va = agg_by_team_game.get((int(v_id), gid), {})
                team_rows.append((
                    int(v_id), gid, season, g["game_date"], int(h_id) if h_id else None, 0,
                    int(v_pts), int(h_pts),
                    _clean_float(va.get("fg3m")), _clean_float(va.get("reb")), _clean_float(va.get("ast")),
                    _clean_float(va.get("stl")), _clean_float(va.get("blk")), _clean_float(va.get("tov")),
                    1 if int(v_pts) > int(h_pts) else 0,
                ))

        if team_rows:
            conn.executemany(
                """
                INSERT INTO team_game_stats (
                    team_id, game_id, season, game_date, opponent_team_id, is_home,
                    pts, opp_pts, fg3m, reb, ast, stl, blk, tov, won, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(team_id, game_id) DO UPDATE SET
                    game_date=excluded.game_date, opponent_team_id=excluded.opponent_team_id,
                    is_home=excluded.is_home, pts=excluded.pts, opp_pts=excluded.opp_pts,
                    fg3m=excluded.fg3m, reb=excluded.reb, ast=excluded.ast,
                    stl=excluded.stl, blk=excluded.blk, tov=excluded.tov,
                    won=excluded.won, updated_at=datetime('now')
                """,
                team_rows,
            )
            counts["team_game_stats"] = len(team_rows)

        if raw_stats_df.empty:
            return counts

        stats_df = _add_combo_columns(raw_stats_df)

        # Participation counts per player
        part_counts = (
            stats_df.groupby(["player_id", "participation_status"]).size().unstack(fill_value=0)
        )

        # Only eligible, verified appearances enter averages and hit-rate denominators
        eligible_df = stats_df[
            (stats_df["participation_status"] == "played") & (stats_df["verified"] == 1)
        ].sort_values(["player_id", "game_date", "game_id"], ascending=[True, False, False])

        last10_rows: list[tuple[Any, ...]] = []
        season_rows: list[tuple[Any, ...]] = []
        hit_rows: list[tuple[Any, ...]] = []

        lb_player_pool: dict[tuple[str, str], list[dict[str, Any]]] = {
            (cat, win): [] for cat in LEADERBOARD_CATEGORIES for win in ("l5", "l10", "season")
        }

        for pid, grp in eligible_df.groupby("player_id", sort=False):
            pid_int = int(pid)
            full_name = str(grp.iloc[0]["full_name"])
            team_abbr = grp.iloc[0]["team_abbr"] if pd.notna(grp.iloc[0]["team_abbr"]) else None
            gp = len(grp)
            l10 = grp.iloc[:10]
            l5 = grp.iloc[:5]
            as_of = str(grp.iloc[0]["game_date"])

            dnp_cnt = int(part_counts.loc[pid, "dnp"]) if pid in part_counts.index and "dnp" in part_counts.columns else 0
            unk_cnt = int(part_counts.loc[pid, "unknown"]) if pid in part_counts.index and "unknown" in part_counts.columns else 0

            # Build player_last10 row
            l10_dict: dict[str, Any] = {
                "player_id": pid_int,
                "season": season,
                "games_count": len(l10),
                "l5_games_count": len(l5),
                "as_of_date": as_of,
            }
            for stat in ("pts", "reb", "ast", "fg3m"):
                st = _series_stats(l10[stat])
                l10_dict[f"{stat}_l5"] = _clean_float(pd.to_numeric(l5[stat], errors="coerce").dropna().mean()) if l5[stat].notna().any() else None
                l10_dict[f"{stat}_l10"] = st["avg"]
                l10_dict[f"{stat}_median"] = st["median"]
                l10_dict[f"{stat}_std"] = st["std"]
                l10_dict[f"{stat}_min"] = st["min"]
                l10_dict[f"{stat}_max"] = st["max"]
                l10_dict[f"{stat}_trend_5v5"] = _trend_5v5(grp[stat])

            for stat in ("fgm", "fga", "fg_pct", "ftm", "fta", "ft_pct", "oreb", "dreb",
                         "stl", "blk", "tov", "minutes", "plus_minus", "pra", "pr", "pa", "ra", "stocks"):
                col_l5 = "min_l5" if stat == "minutes" else f"{stat}_l5"
                col_l10 = "min_l10" if stat == "minutes" else f"{stat}_l10"
                s5 = pd.to_numeric(l5[stat], errors="coerce").dropna()
                s10 = pd.to_numeric(l10[stat], errors="coerce").dropna()
                l10_dict[col_l5] = _clean_float(s5.mean()) if not s5.empty else None
                l10_dict[col_l10] = _clean_float(s10.mean()) if not s10.empty else None

            last10_rows.append(tuple(l10_dict.values()))

            # Build player_season_stats row
            sea_dict: dict[str, Any] = {
                "player_id": pid_int,
                "season": season,
                "games_played": gp,
                "dnp_count": dnp_cnt,
                "unknown_count": unk_cnt,
            }
            for stat in ALL_STATS:
                key = "min_avg" if stat == "minutes" else (stat if stat in ("fg_pct", "ft_pct") else f"{stat}_avg")
                ss = pd.to_numeric(grp[stat], errors="coerce").dropna()
                sea_dict[key] = _clean_float(ss.mean()) if not ss.empty else None

            for stat in ("pts", "reb", "ast", "fg3m"):
                st = _series_stats(grp[stat])
                sea_dict[f"{stat}_median"] = st["median"]
                sea_dict[f"{stat}_std"] = st["std"]
                sea_dict[f"{stat}_min"] = st["min"]
                sea_dict[f"{stat}_max"] = st["max"]

            season_rows.append(tuple(sea_dict.values()))

            # Leaderboard pools
            for cat in LEADERBOARD_CATEGORIES:
                trend = _trend_5v5(grp[cat])
                for win_label, df_win in (("l5", l5), ("l10", l10), ("season", grp)):
                    vals = pd.to_numeric(df_win[cat], errors="coerce").dropna()
                    if vals.empty:
                        continue
                    lb_player_pool[(cat, win_label)].append({
                        "entity_id": pid_int,
                        "entity_name": full_name,
                        "team_abbr": team_abbr,
                        "value": _clean_float(vals.mean()),
                        "games_count": len(vals),
                        "trend_5v5": trend,
                    })

            # Hit-rate history snapshots
            for stat, thresholds in DEFAULT_HIT_RATE_THRESHOLDS.items():
                for win_label, df_win in (("l5", l5), ("l10", l10), ("season", grp)):
                    vals_list = [_clean_float(v) for v in df_win[stat].tolist()]
                    for thresh in thresholds:
                        hr = compute_hit_rate(vals_list, thresh, "over")
                        if hr["opportunities"] == 0:
                            continue
                        hit_rows.append((
                            snap_date, pid_int, season, stat, float(thresh), win_label,
                            hr["hits"], hr["opportunities"], hr["hit_pct"], hr["consecutive_hits"],
                        ))

        if last10_rows:
            l10_cols = [
                "player_id", "season", "games_count", "l5_games_count", "as_of_date",
                "pts_l5", "pts_l10", "pts_median", "pts_std", "pts_min", "pts_max", "pts_trend_5v5",
                "reb_l5", "reb_l10", "reb_median", "reb_std", "reb_min", "reb_max", "reb_trend_5v5",
                "ast_l5", "ast_l10", "ast_median", "ast_std", "ast_min", "ast_max", "ast_trend_5v5",
                "fg3m_l5", "fg3m_l10", "fg3m_median", "fg3m_std", "fg3m_min", "fg3m_max", "fg3m_trend_5v5",
                "fgm_l5", "fgm_l10", "fga_l5", "fga_l10", "fg_pct_l5", "fg_pct_l10",
                "ftm_l5", "ftm_l10", "fta_l5", "fta_l10", "ft_pct_l5", "ft_pct_l10",
                "oreb_l5", "oreb_l10", "dreb_l5", "dreb_l10",
                "stl_l5", "stl_l10", "blk_l5", "blk_l10", "tov_l5", "tov_l10",
                "min_l5", "min_l10", "plus_minus_l5", "plus_minus_l10",
                "pra_l5", "pra_l10", "pr_l5", "pr_l10", "pa_l5", "pa_l10",
                "ra_l5", "ra_l10", "stocks_l5", "stocks_l10",
            ]
            ph = ", ".join(["?"] * len(l10_cols))
            updates = ", ".join(f"{c}=excluded.{c}" for c in l10_cols[2:])
            conn.executemany(
                f"INSERT INTO player_last10 ({', '.join(l10_cols)}) VALUES ({ph}) "
                f"ON CONFLICT(player_id, season) DO UPDATE SET {updates}, updated_at=datetime('now')",
                last10_rows,
            )
            counts["player_last10"] = len(last10_rows)

        if season_rows:
            sea_cols = [
                "player_id", "season", "games_played", "dnp_count", "unknown_count",
                "pts_avg", "reb_avg", "ast_avg", "fg3m_avg", "fgm_avg", "fga_avg", "fg_pct",
                "ftm_avg", "fta_avg", "ft_pct", "oreb_avg", "dreb_avg", "stl_avg", "blk_avg", "tov_avg",
                "min_avg", "plus_minus_avg", "pra_avg", "pr_avg", "pa_avg", "ra_avg", "stocks_avg",
                "pts_median", "pts_std", "pts_min", "pts_max",
                "reb_median", "reb_std", "reb_min", "reb_max",
                "ast_median", "ast_std", "ast_min", "ast_max",
                "fg3m_median", "fg3m_std", "fg3m_min", "fg3m_max",
            ]
            ph = ", ".join(["?"] * len(sea_cols))
            updates = ", ".join(f"{c}=excluded.{c}" for c in sea_cols[2:])
            conn.executemany(
                f"INSERT INTO player_season_stats ({', '.join(sea_cols)}) VALUES ({ph}) "
                f"ON CONFLICT(player_id, season) DO UPDATE SET {updates}, updated_at=datetime('now')",
                season_rows,
            )
            counts["player_season_stats"] = len(season_rows)

        if hit_rows:
            conn.executemany(
                """
                INSERT INTO hit_rate_history (
                    snapshot_date, player_id, season, stat, threshold, window_label,
                    hits, opportunities, hit_pct, consecutive_hits
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(snapshot_date, player_id, season, stat, threshold, window_label) DO UPDATE SET
                    hits=excluded.hits, opportunities=excluded.opportunities,
                    hit_pct=excluded.hit_pct, consecutive_hits=excluded.consecutive_hits
                """,
                hit_rows,
            )
            counts["hit_rate_history"] = len(hit_rows)

        # Leaderboard snapshots (players + team points)
        snap_rows: list[tuple[Any, ...]] = []
        for (cat, win_label), entries in lb_player_pool.items():
            ranked = sorted(entries, key=lambda x: (x["value"] if x["value"] is not None else -1e9, x["games_count"]), reverse=True)[:50]
            for idx, e in enumerate(ranked, start=1):
                snap_rows.append((
                    snap_date, season, cat, win_label, "player",
                    e["entity_id"], e["entity_name"], e["team_abbr"],
                    idx, e["value"], e["games_count"], e["trend_5v5"],
                ))

        tgs_df = pd.read_sql_query(
            """
            SELECT tgs.team_id, t.full_name, t.abbreviation, tgs.game_date, tgs.pts
            FROM team_game_stats tgs
            JOIN teams t ON t.id = tgs.team_id
            WHERE tgs.season = ?
            ORDER BY tgs.team_id, tgs.game_date DESC
            """,
            conn,
            params=(season,),
        )
        if not tgs_df.empty:
            for win_label, n in (("l5", 5), ("l10", 10), ("season", None)):
                team_entries: list[dict[str, Any]] = []
                for tid, tgrp in tgs_df.groupby("team_id", sort=False):
                    sub = tgrp.iloc[:n] if n else tgrp
                    pts_s = pd.to_numeric(sub["pts"], errors="coerce").dropna()
                    if pts_s.empty:
                        continue
                    team_entries.append({
                        "entity_id": int(tid),
                        "entity_name": str(tgrp.iloc[0]["full_name"]),
                        "team_abbr": str(tgrp.iloc[0]["abbreviation"]),
                        "value": _clean_float(pts_s.mean()),
                        "games_count": len(pts_s),
                        "trend_5v5": _trend_5v5(tgrp["pts"]),
                    })
                team_entries.sort(key=lambda x: x["value"] if x["value"] is not None else -1e9, reverse=True)
                for idx, e in enumerate(team_entries, start=1):
                    snap_rows.append((
                        snap_date, season, "team_pts", win_label, "team",
                        e["entity_id"], e["entity_name"], e["team_abbr"],
                        idx, e["value"], e["games_count"], e["trend_5v5"],
                    ))

        if snap_rows:
            conn.executemany(
                """
                INSERT INTO leaderboard_snapshots (
                    snapshot_date, season, category, window_label, entity_type,
                    entity_id, entity_name, team_abbr, rank, value, games_count, trend_5v5
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(snapshot_date, season, category, window_label, entity_type, entity_id) DO UPDATE SET
                    entity_name=excluded.entity_name, team_abbr=excluded.team_abbr,
                    rank=excluded.rank, value=excluded.value,
                    games_count=excluded.games_count, trend_5v5=excluded.trend_5v5
                """,
                snap_rows,
            )
            counts["leaderboard_snapshots"] = len(snap_rows)

    return counts
