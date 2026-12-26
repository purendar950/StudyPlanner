"""Unit tests for zero-B2 static catalog loading, prebuilt access index, and bounded B2 cache."""
import asyncio

from app.core.b2 import BackblazeStorage
from app.core import static_catalog
from app.services import catalog_policy


def test_prebuilt_catalog_access_index_loads_without_b2(monkeypatch):
    catalog_policy.invalidate_catalog_access_cache()

    async def fail_b2(*args, **kwargs):
        raise AssertionError("b2_storage should not be called when prebuilt catalog_access_index.json exists")

    monkeypatch.setattr(catalog_policy, "_load_catalog_json", fail_b2)
    idx = asyncio.run(catalog_policy.get_catalog_access_index())
    assert len(idx) > 1000
    assert "cgl-01-oct-2026-shift-1" in idx


def test_static_catalog_uses_local_or_cdn_before_b2(monkeypatch, tmp_path):
    static_catalog.purge_public_catalog_cache()
    monkeypatch.setattr(static_catalog, "_fetch_cdn_sync", lambda k: {"boards": [{"id": "ssc"}]} if k == "catalog/v2/boards.json" else None)

    monkeypatch.setattr(static_catalog, "public_snapshot", lambda: {"docs": {}})

    class FakeSettings:
        catalog_overlay = False
        fallback_root = tmp_path

    monkeypatch.setattr(static_catalog, "get_settings", lambda: FakeSettings())

    def fail_b2_sync(*args, **kwargs):
        raise AssertionError("B2 should not be called when CDN serves public catalog")

    monkeypatch.setattr(static_catalog.b2_storage, "_get_json_sync", fail_b2_sync)

    res = asyncio.run(static_catalog.get_public_json("catalog/v2/boards.json", ttl=1800))
    assert res == {"boards": [{"id": "ssc"}]}


def test_b2_lru_cache_is_bounded():
    store = BackblazeStorage()
    store._MAX_MEM_ENTRIES = 5
    for i in range(10):
        store._put_mem(f"k{i}", 1000.0 + i, {"i": i})
    assert len(store._cache) == 5
    assert "k0" not in store._cache
    assert "k9" in store._cache
