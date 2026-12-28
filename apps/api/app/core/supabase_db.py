import asyncio
from collections.abc import Iterable
from typing import Any
import httpx

from app.core.config import get_settings
from app.core.logging_utils import get_logger

logger = get_logger("supabase")


class SupabaseClient:
    """Pooled async client for Supabase PostgREST, RPC, and Auth with safe filter helpers."""

    def __init__(self) -> None:
        self._client: httpx.AsyncClient | None = None
        self._loop: asyncio.AbstractEventLoop | None = None

    @staticmethod
    def eq_(value: Any) -> str:
        """Build an exact PostgREST eq. filter string."""
        return f"eq.{str(value)}"

    @staticmethod
    def ilike_exact(value: str) -> str:
        """Build a wildcard-escaped case-insensitive exact ilike. filter."""
        escaped = (
            str(value)
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
            .replace("*", "")
        )
        return f"ilike.{escaped}"

    @staticmethod
    def in_(values: Iterable[Any]) -> str:
        """Build a safely quoted PostgREST in.(...) filter avoiding syntax injection."""
        cleaned: list[str] = []
        for raw in values:
            s = str(raw).strip()
            if not s:
                continue
            if any(ch in s for ch in (",", "(", ")", '"', "\\", " ", "\t", "\n")):
                s_esc = s.replace("\\", "\\\\").replace('"', '\\"')
                cleaned.append(f'"{s_esc}"')
            else:
                cleaned.append(s)
        return f"in.({','.join(cleaned)})"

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
            "Content-Type": "application/json",
        }
        if not settings.supabase_service_role_key.startswith("sb_secret_"):
            h["Authorization"] = f"Bearer {settings.supabase_service_role_key}"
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

    async def select_all(
        self,
        table: str,
        select: str = "*",
        filters: dict[str, str] | None = None,
        order: str = "id.asc",
        max_rows: int = 50000,
        page_size: int = 500,
    ) -> list[dict[str, Any]]:
        """Read in pages: PostgREST silently caps one response (1,000 rows by default).

        `order` must be stable (end with a unique column). Goes through `self.select`.
        """
        out: list[dict[str, Any]] = []
        while len(out) < max_rows:
            rows, _ = await self.select(
                table, select=select, filters=filters, order=order, limit=page_size, offset=len(out)
            )
            out.extend(rows or [])
            if len(rows or []) < page_size:
                break
        return out[:max_rows]

    async def insert(
        self,
        table: str,
        payload: dict[str, Any] | list[dict[str, Any]],
        upsert: bool = False,
        ignore_duplicates: bool = False,
        on_conflict: str | None = None,
    ) -> list[dict[str, Any]]:
        prefer = "return=representation"
        if ignore_duplicates:
            prefer = "resolution=ignore-duplicates,return=representation"
        elif upsert:
            prefer = "resolution=merge-duplicates,return=representation"
        client = await self.get_client()
        res = await client.post(self._rest_url(table), headers=self._headers(prefer), json=payload,
                                params={"on_conflict": on_conflict} if on_conflict else None)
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

    async def fetch_jwks(self) -> list[dict[str, Any]]:
        """Public keys Supabase signs user sessions with."""
        settings = get_settings()
        client = await self.get_client()
        res = await client.get(f"{settings.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json", timeout=5.0)
        res.raise_for_status()
        return res.json().get("keys") or []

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
