import os
import re
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    bdl_api_key: str
    bdl_base_url: str
    database_path: str
    api_min_interval_seconds: float
    api_max_retries: int
    api_timeout_seconds: float
    default_season: int
    admin_refresh_token: str
    timezone: str
    primary_cron_hour: int
    primary_cron_minute: int
    reconcile_cron_hour: int
    reconcile_cron_minute: int
    cache_ttl_seconds: int


def get_settings() -> Settings:
    return Settings(
        bdl_api_key=os.getenv("BALLDONTLIE_API_KEY", "").strip(),
        bdl_base_url="https://api.balldontlie.io/v1",
        database_path=os.getenv("DATABASE_PATH", "./data/nba_analytics.sqlite"),
        api_min_interval_seconds=float(os.getenv("API_MIN_INTERVAL_SECONDS", "1.05")),
        api_max_retries=int(os.getenv("API_MAX_RETRIES", "4")),
        api_timeout_seconds=float(os.getenv("API_TIMEOUT_SECONDS", "20")),
        default_season=int(os.getenv("DEFAULT_SEASON", "2026")),
        admin_refresh_token=os.getenv("ADMIN_REFRESH_TOKEN", "").strip(),
        timezone=os.getenv("TIMEZONE", "America/New_York"),
        primary_cron_hour=int(os.getenv("PRIMARY_CRON_HOUR", "2")),
        primary_cron_minute=int(os.getenv("PRIMARY_CRON_MINUTE", "30")),
        reconcile_cron_hour=int(os.getenv("RECONCILE_CRON_HOUR", "6")),
        reconcile_cron_minute=int(os.getenv("RECONCILE_CRON_MINUTE", "0")),
        cache_ttl_seconds=int(os.getenv("CACHE_TTL_SECONDS", "60")),
    )


def redact_secrets(message: str, api_key: str = "") -> str:
    """Strip API keys and Authorization headers from logs or error messages."""
    text = str(message or "")
    key = api_key or os.getenv("BALLDONTLIE_API_KEY", "").strip()
    if key and len(key) >= 4:
        text = text.replace(key, "[REDACTED_API_KEY]")
    text = re.sub(r"(Authorization\s*[:=]\s*)(?:Bearer\s+)?[^\s,;\"']+", r"\1[REDACTED]", text, flags=re.IGNORECASE)
    return text
