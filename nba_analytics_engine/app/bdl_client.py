import asyncio
import time
from typing import Any, Iterable, Optional

import httpx

from app.config import Settings, redact_secrets

# Strictly BALLDONTLIE ALL-STAR endpoints only (no GOAT-only endpoints).
ALLOWED_PATHS = frozenset({"/teams", "/players", "/players/active", "/games", "/stats"})


class BDLClientError(RuntimeError):
    """Sanitized BALLDONTLIE client error (never contains API keys)."""


class BDLClient:
    """Throttled, paginated async client for BALLDONTLIE v1 ALL-STAR endpoints."""

    def __init__(self, settings: Settings, transport: Optional[httpx.AsyncBaseTransport] = None):
        self.settings = settings
        self.base_url = settings.bdl_base_url.rstrip("/")
        self._last_request_at = 0.0
        self._throttle_lock = asyncio.Lock()
        self._transport = transport
        self.retry_count = 0

    def _headers(self) -> dict[str, str]:
        if not self.settings.bdl_api_key:
            raise BDLClientError("BALLDONTLIE_API_KEY is not configured in the backend environment.")
        # Official BALLDONTLIE v1 auth passes the raw API key in Authorization header.
        return {"Authorization": self.settings.bdl_api_key, "Accept": "application/json"}

    async def _throttle(self) -> None:
        async with self._throttle_lock:
            elapsed = time.monotonic() - self._last_request_at
            wait = self.settings.api_min_interval_seconds - elapsed
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_request_at = time.monotonic()

    async def _get_json(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        if path not in ALLOWED_PATHS:
            raise BDLClientError(f"Endpoint {path} is not in the allowed ALL-STAR endpoint list.")
        url = f"{self.base_url}{path}"
        headers = self._headers()

        last_err = ""
        for attempt in range(self.settings.api_max_retries + 1):
            await self._throttle()
            try:
                async with httpx.AsyncClient(
                    timeout=self.settings.api_timeout_seconds,
                    transport=self._transport,
                ) as client:
                    resp = await client.get(url, headers=headers, params=params)
                if resp.status_code == 200:
                    return resp.json()
                if resp.status_code == 429 or resp.status_code >= 500:
                    self.retry_count += 1
                    retry_after = resp.headers.get("Retry-After")
                    delay = float(retry_after) if retry_after and retry_after.isdigit() else (2 ** attempt)
                    last_err = f"HTTP {resp.status_code} on {path}"
                    if attempt < self.settings.api_max_retries:
                        await asyncio.sleep(min(delay, 30.0))
                        continue
                raise BDLClientError(
                    redact_secrets(f"BALLDONTLIE HTTP {resp.status_code} on {path}", self.settings.bdl_api_key)
                )
            except BDLClientError:
                raise
            except Exception as exc:
                self.retry_count += 1
                last_err = redact_secrets(f"{type(exc).__name__}: {exc}", self.settings.bdl_api_key)
                if attempt < self.settings.api_max_retries:
                    await asyncio.sleep(min(2 ** attempt, 16.0))
                    continue
        raise BDLClientError(f"BALLDONTLIE request failed after retries ({path}): {last_err}")

    async def _paginate(
        self,
        path: str,
        params: dict[str, Any],
        per_page: int = 100,
        max_pages: int = 200,
    ) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        cursor: Optional[int] = None
        for _ in range(max_pages):
            q = dict(params)
            q["per_page"] = per_page
            if cursor is not None:
                q["cursor"] = cursor
            payload = await self._get_json(path, q)
            data = payload.get("data") or []
            results.extend(data)
            next_cursor = (payload.get("meta") or {}).get("next_cursor")
            if not next_cursor or not data:
                break
            cursor = next_cursor
        return results

    async def get_teams(self) -> list[dict[str, Any]]:
        payload = await self._get_json("/teams", {})
        return payload.get("data") or []

    async def get_players(self, max_pages: int = 60) -> list[dict[str, Any]]:
        return await self._paginate("/players", {}, per_page=100, max_pages=max_pages)

    async def get_active_players(self, max_pages: int = 20) -> list[dict[str, Any]]:
        return await self._paginate("/players/active", {}, per_page=100, max_pages=max_pages)

    async def get_games(
        self,
        seasons: Optional[Iterable[int]] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        dates: Optional[Iterable[str]] = None,
        max_pages: int = 50,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {}
        if seasons:
            params["seasons[]"] = list(seasons)
        if start_date:
            params["start_date"] = start_date
        if end_date:
            params["end_date"] = end_date
        if dates:
            params["dates[]"] = list(dates)
        return await self._paginate("/games", params, per_page=100, max_pages=max_pages)

    async def get_stats(
        self,
        game_ids: Optional[Iterable[int]] = None,
        seasons: Optional[Iterable[int]] = None,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        dates: Optional[Iterable[str]] = None,
        max_pages: int = 120,
    ) -> list[dict[str, Any]]:
        params: dict[str, Any] = {}
        if game_ids:
            params["game_ids[]"] = list(game_ids)
        if seasons:
            params["seasons[]"] = list(seasons)
        if start_date:
            params["start_date"] = start_date
        if end_date:
            params["end_date"] = end_date
        if dates:
            params["dates[]"] = list(dates)
        return await self._paginate("/stats", params, per_page=100, max_pages=max_pages)
