import os
import sqlite3
from contextlib import contextmanager
from typing import Iterator

MIGRATIONS: list[tuple[int, str, str]] = [
    (
        1,
        "initial_schema",
        """
        CREATE TABLE IF NOT EXISTS teams (
            id INTEGER PRIMARY KEY,
            conference TEXT,
            division TEXT,
            city TEXT,
            name TEXT NOT NULL,
            full_name TEXT NOT NULL,
            abbreviation TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS players (
            id INTEGER PRIMARY KEY,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            full_name TEXT NOT NULL,
            position TEXT,
            height TEXT,
            weight TEXT,
            jersey_number TEXT,
            college TEXT,
            country TEXT,
            draft_year INTEGER,
            draft_round INTEGER,
            draft_number INTEGER,
            team_id INTEGER REFERENCES teams(id),
            is_active INTEGER,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_players_team ON players(team_id);
        CREATE INDEX IF NOT EXISTS idx_players_name ON players(full_name);

        CREATE TABLE IF NOT EXISTS games (
            id INTEGER PRIMARY KEY,
            date TEXT NOT NULL,
            season INTEGER NOT NULL,
            status TEXT NOT NULL,
            period INTEGER,
            time TEXT,
            postseason INTEGER NOT NULL DEFAULT 0,
            home_team_id INTEGER REFERENCES teams(id),
            visitor_team_id INTEGER REFERENCES teams(id),
            home_team_score INTEGER,
            visitor_team_score INTEGER,
            is_final INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_games_date ON games(date);
        CREATE INDEX IF NOT EXISTS idx_games_season ON games(season);
        CREATE INDEX IF NOT EXISTS idx_games_final ON games(is_final);

        CREATE TABLE IF NOT EXISTS player_game_stats (
            id INTEGER PRIMARY KEY,
            player_id INTEGER NOT NULL REFERENCES players(id),
            game_id INTEGER NOT NULL REFERENCES games(id),
            team_id INTEGER REFERENCES teams(id),
            season INTEGER NOT NULL,
            game_date TEXT NOT NULL,
            min_str TEXT,
            minutes REAL,
            pts INTEGER,
            reb INTEGER,
            ast INTEGER,
            fg3m INTEGER,
            fg3a INTEGER,
            fg3_pct REAL,
            fgm INTEGER,
            fga INTEGER,
            fg_pct REAL,
            ftm INTEGER,
            fta INTEGER,
            ft_pct REAL,
            oreb INTEGER,
            dreb INTEGER,
            stl INTEGER,
            blk INTEGER,
            tov INTEGER,
            pf INTEGER,
            plus_minus INTEGER,
            participation_status TEXT NOT NULL DEFAULT 'unknown'
                CHECK (participation_status IN ('played', 'dnp', 'unknown')),
            verified INTEGER NOT NULL DEFAULT 1,
            source TEXT NOT NULL DEFAULT 'BALLDONTLIE',
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (player_id, game_id)
        );
        CREATE INDEX IF NOT EXISTS idx_pgs_player_date ON player_game_stats(player_id, game_date DESC);
        CREATE INDEX IF NOT EXISTS idx_pgs_game ON player_game_stats(game_id);
        CREATE INDEX IF NOT EXISTS idx_pgs_season ON player_game_stats(season);

        CREATE TABLE IF NOT EXISTS team_game_stats (
            team_id INTEGER NOT NULL REFERENCES teams(id),
            game_id INTEGER NOT NULL REFERENCES games(id),
            season INTEGER NOT NULL,
            game_date TEXT NOT NULL,
            opponent_team_id INTEGER REFERENCES teams(id),
            is_home INTEGER NOT NULL,
            pts INTEGER,
            opp_pts INTEGER,
            fg3m INTEGER,
            reb INTEGER,
            ast INTEGER,
            stl INTEGER,
            blk INTEGER,
            tov INTEGER,
            won INTEGER,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (team_id, game_id)
        );
        CREATE INDEX IF NOT EXISTS idx_tgs_team_date ON team_game_stats(team_id, game_date DESC);
        CREATE INDEX IF NOT EXISTS idx_tgs_season ON team_game_stats(season);

        CREATE TABLE IF NOT EXISTS player_last10 (
            player_id INTEGER NOT NULL REFERENCES players(id),
            season INTEGER NOT NULL,
            games_count INTEGER NOT NULL,
            l5_games_count INTEGER NOT NULL,
            as_of_date TEXT,
            pts_l5 REAL, pts_l10 REAL, pts_median REAL, pts_std REAL, pts_min REAL, pts_max REAL, pts_trend_5v5 REAL,
            reb_l5 REAL, reb_l10 REAL, reb_median REAL, reb_std REAL, reb_min REAL, reb_max REAL, reb_trend_5v5 REAL,
            ast_l5 REAL, ast_l10 REAL, ast_median REAL, ast_std REAL, ast_min REAL, ast_max REAL, ast_trend_5v5 REAL,
            fg3m_l5 REAL, fg3m_l10 REAL, fg3m_median REAL, fg3m_std REAL, fg3m_min REAL, fg3m_max REAL, fg3m_trend_5v5 REAL,
            fgm_l5 REAL, fgm_l10 REAL,
            fga_l5 REAL, fga_l10 REAL,
            fg_pct_l5 REAL, fg_pct_l10 REAL,
            ftm_l5 REAL, ftm_l10 REAL,
            fta_l5 REAL, fta_l10 REAL,
            ft_pct_l5 REAL, ft_pct_l10 REAL,
            oreb_l5 REAL, oreb_l10 REAL,
            dreb_l5 REAL, dreb_l10 REAL,
            stl_l5 REAL, stl_l10 REAL,
            blk_l5 REAL, blk_l10 REAL,
            tov_l5 REAL, tov_l10 REAL,
            min_l5 REAL, min_l10 REAL,
            plus_minus_l5 REAL, plus_minus_l10 REAL,
            pra_l5 REAL, pra_l10 REAL,
            pr_l5 REAL, pr_l10 REAL,
            pa_l5 REAL, pa_l10 REAL,
            ra_l5 REAL, ra_l10 REAL,
            stocks_l5 REAL, stocks_l10 REAL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (player_id, season)
        );

        CREATE TABLE IF NOT EXISTS player_season_stats (
            player_id INTEGER NOT NULL REFERENCES players(id),
            season INTEGER NOT NULL,
            games_played INTEGER NOT NULL,
            dnp_count INTEGER NOT NULL DEFAULT 0,
            unknown_count INTEGER NOT NULL DEFAULT 0,
            pts_avg REAL, reb_avg REAL, ast_avg REAL,
            fg3m_avg REAL, fgm_avg REAL, fga_avg REAL, fg_pct REAL,
            ftm_avg REAL, fta_avg REAL, ft_pct REAL,
            oreb_avg REAL, dreb_avg REAL,
            stl_avg REAL, blk_avg REAL, tov_avg REAL,
            min_avg REAL, plus_minus_avg REAL,
            pra_avg REAL, pr_avg REAL, pa_avg REAL, ra_avg REAL, stocks_avg REAL,
            pts_median REAL, pts_std REAL, pts_min REAL, pts_max REAL,
            reb_median REAL, reb_std REAL, reb_min REAL, reb_max REAL,
            ast_median REAL, ast_std REAL, ast_min REAL, ast_max REAL,
            fg3m_median REAL, fg3m_std REAL, fg3m_min REAL, fg3m_max REAL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (player_id, season)
        );

        CREATE TABLE IF NOT EXISTS hit_rate_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            snapshot_date TEXT NOT NULL,
            player_id INTEGER NOT NULL REFERENCES players(id),
            season INTEGER NOT NULL,
            stat TEXT NOT NULL,
            threshold REAL NOT NULL,
            window_label TEXT NOT NULL CHECK (window_label IN ('l5', 'l10', 'season')),
            hits INTEGER NOT NULL,
            opportunities INTEGER NOT NULL,
            hit_pct REAL,
            consecutive_hits INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (snapshot_date, player_id, season, stat, threshold, window_label)
        );
        CREATE INDEX IF NOT EXISTS idx_hrh_lookup ON hit_rate_history(season, stat, threshold, window_label, snapshot_date DESC);

        CREATE TABLE IF NOT EXISTS leaderboard_snapshots (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            snapshot_date TEXT NOT NULL,
            season INTEGER NOT NULL,
            category TEXT NOT NULL,
            window_label TEXT NOT NULL CHECK (window_label IN ('l5', 'l10', 'season')),
            entity_type TEXT NOT NULL CHECK (entity_type IN ('player', 'team')),
            entity_id INTEGER NOT NULL,
            entity_name TEXT NOT NULL,
            team_abbr TEXT,
            rank INTEGER NOT NULL,
            value REAL,
            games_count INTEGER NOT NULL,
            trend_5v5 REAL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE (snapshot_date, season, category, window_label, entity_type, entity_id)
        );
        CREATE INDEX IF NOT EXISTS idx_lbs_lookup ON leaderboard_snapshots(season, category, window_label, snapshot_date DESC, rank ASC);

        CREATE TABLE IF NOT EXISTS ingestion_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            job_type TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('running', 'success', 'partial', 'failed')),
            started_at TEXT NOT NULL,
            finished_at TEXT,
            season INTEGER,
            start_date TEXT,
            end_date TEXT,
            teams_upserted INTEGER NOT NULL DEFAULT 0,
            players_upserted INTEGER NOT NULL DEFAULT 0,
            games_upserted INTEGER NOT NULL DEFAULT 0,
            stats_upserted INTEGER NOT NULL DEFAULT 0,
            snapshots_created INTEGER NOT NULL DEFAULT 0,
            retries INTEGER NOT NULL DEFAULT 0,
            error_message TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_ing_started ON ingestion_logs(started_at DESC);
        """,
    ),
    (
        2,
        "allow_historical_team_abbreviations",
        """
        PRAGMA foreign_keys=OFF;
        CREATE TABLE IF NOT EXISTS teams_new (
            id INTEGER PRIMARY KEY,
            conference TEXT,
            division TEXT,
            city TEXT,
            name TEXT NOT NULL,
            full_name TEXT NOT NULL,
            abbreviation TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT OR IGNORE INTO teams_new (id, conference, division, city, name, full_name, abbreviation, updated_at)
            SELECT id, conference, division, city, name, full_name, abbreviation, updated_at FROM teams;
        DROP TABLE teams;
        ALTER TABLE teams_new RENAME TO teams;
        CREATE INDEX IF NOT EXISTS idx_teams_abbr ON teams(abbreviation);
        PRAGMA foreign_keys=ON;
        """,
    ),
]


def connect(db_path: str) -> sqlite3.Connection:
    parent = os.path.dirname(os.path.abspath(db_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


@contextmanager
def get_conn(db_path: str) -> Iterator[sqlite3.Connection]:
    conn = connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def run_migrations(db_path: str) -> list[str]:
    applied: list[str] = []
    with get_conn(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL DEFAULT (datetime('now'))
            );
            """
        )
        existing = {
            row["version"] for row in conn.execute("SELECT version FROM schema_migrations").fetchall()
        }
        for version, name, sql in MIGRATIONS:
            if version in existing:
                continue
            conn.executescript(sql)
            conn.execute(
                "INSERT INTO schema_migrations (version, name) VALUES (?, ?)",
                (version, name),
            )
            applied.append(f"{version}_{name}")
    return applied
