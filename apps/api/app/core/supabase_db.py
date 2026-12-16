import asyncio
from typing import Any
import httpx

from app.core.config import get_settings


class SupabaseClient:
    """Pooled async client for Supabase PostgREST, RPC, and Auth."""

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    async def get_client(self) -> httpx.AsyncClient:
        loop = asyncio.get_running_loop()
        if self._client is None or self._client.is_closed or self._loop is not loop:
            if self._client is not None and not self._client.is_closed and self._loop is loop:
                await self._client.aclose()
            self._loop = loop
            self._client = httpx.AsyncClient(
                timeout=15.0,
                limits=httpx.Limits(max_keepalive_connections=20, max_connections=50),
            )
        return self._client

    async def aclose(self) -> None:
        if self._client is not None and not self._client.is_closed:
            try:
                await self._client.aclose()
            except Exception:
                pass
        self._client = None
        self._loop = None

    def _headers(self, prefer: str | None = None) -> dict[str, str]:
        settings = get_settings()
        h = {
            "apikey": settings.supabase_service_role_key,
            "Authorization": f"Bearer {settings.supabase_service_role_key}",
            "Content-Type": "application/json",
        }
        if prefer:
            h["Prefer"] = prefer
        return h

    def _rest_url(self, table: str) -> str:
        settings = get_settings()
        return f"{settings.supabase_url.rstrip('/')}/rest/v1/{table}"

    async def select(
        self,
        table: str,
        select: str = "*",
        filters: dict[str, str] | None = None,
        order: str | None = None,
        limit: int | None = None,
        offset: int | None = None,
        count_exact: bool = False,
    ) -> tuple[list[dict[str, Any]], int | None]:
        params: dict[str, str] = {"select": select}
        if filters:
            params.update(filters)
        if order:
            params["order"] = order
        if limit is not None:
            params["limit"] = str(limit)
        if offset is not None:
            params["offset"] = str(offset)

        prefer = "count=exact" if count_exact else None
        client = await self.get_client()
        res = await client.get(self._rest_url(table), headers=self._headers(prefer), params=params)
        res.raise_for_status()
        total = None
        if count_exact:
            cr = res.headers.get("content-range", "")
            if "/" in cr:
                tail = cr.split("/")[-1]
                if tail.isdigit():
                    total = int(tail)
        return res.json(), total

    async def insert(self, table: str, payload: dict[str, Any] | list[dict[str, Any]], upsert: bool = False) -> list[dict[str, Any]]:
        prefer = "return=representation"
        if upsert:
            prefer = "resolution=merge-duplicates,return=representation"
        client = await self.get_client()
        res = await client.post(self._rest_url(table), headers=self._headers(prefer), json=payload)
        res.raise_for_status()
        return res.json()

    async def update(self, table: str, filters: dict[str, str], payload: dict[str, Any]) -> list[dict[str, Any]]:
        client = await self.get_client()
        res = await client.patch(
            self._rest_url(table),
            headers=self._headers("return=representation"),
            params=filters,
            json=payload,
        )
        res.raise_for_status()
        return res.json()

    async def delete(self, table: str, filters: dict[str, str]) -> None:
        client = await self.get_client()
        res = await client.delete(self._rest_url(table), headers=self._headers(), params=filters)
        res.raise_for_status()

    async def verify_token_remote(self, token: str) -> dict[str, Any] | None:
        settings = get_settings()
        if not settings.supabase_url or not settings.supabase_anon_key:
            return None
        client = await self.get_client()
        res = await client.get(
            f"{settings.supabase_url.rstrip('/')}/auth/v1/user",
            headers={
                "apikey": settings.supabase_anon_key,
                "Authorization": f"Bearer {token}",
            },
            timeout=10.0,
        )
        if res.status_code != 200:
            return None
        return res.json()


db = SupabaseClient()
