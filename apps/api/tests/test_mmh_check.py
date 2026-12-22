import json
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers import mmh_sync


class CheckTest(unittest.IsolatedAsyncioTestCase):
    async def test_check_writes_feed_and_dedupes(self):
        store: dict[str, bytes] = {}

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        async def listk(scope, prefix="", ttl=None):
            return []

        calls = {"n": 0}

        async def fake_check(known):
            assert known == set()
            calls["n"] += 1
            return {"items": [{"id": "T", "section": "", "title": "x"}], "errors": []}

        with patch.object(mmh_sync.b2_storage, "upload_bytes", up), \
             patch.object(mmh_sync.b2_storage, "get_json", get), \
             patch.object(mmh_sync.b2_storage, "purge_cache", purge), \
             patch.object(mmh_sync.b2_storage, "list_keys", listk), \
             patch.object(mmh_sync.mmh_catalog, "check_for_new", fake_check):
            out = await mmh_sync.run_check()
            self.assertEqual(out["total_new"], 1)
            out2 = await mmh_sync.run_check()
            self.assertEqual(out2["total_new"], 0)   # same test is not re-added

        feed = json.loads(store[mmh_sync.FEED_KEY])
        self.assertEqual(len(feed["items"]), 1)
        self.assertEqual(feed["items"][0]["status"], "new")
        self.assertTrue(feed["last_check_at"])
        self.assertEqual(calls["n"], 2)

    async def test_cron_guard(self):
        with patch.object(mmh_sync, "get_settings") as gs:
            gs.return_value.cron_secret = "s3cret"
            with self.assertRaises(HTTPException):
                mmh_sync.require_cron_secret("Bearer wrong")
            self.assertIsNone(mmh_sync.require_cron_secret("Bearer s3cret"))
            gs.return_value.cron_secret = ""
            with self.assertRaises(HTTPException):
                mmh_sync.require_cron_secret("Bearer ")

    async def test_whats_new_sync_imports_and_notifies_admin_only(self):
        store: dict[str, bytes] = {}
        sent_tg: list[tuple[str, str]] = []

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        async def listk(scope, prefix="", ttl=None):
            return []

        async def fake_wn(known):
            return {
                "entries": [{"title": "CPO 2026", "date": "2026-12-15", "link": "/exams/mocks.html?exam-ssc-sub&b=ssc&p=2026/cpo"}],
                "items": [
                    {
                        "id": "CPO-1",
                        "section": "",
                        "title": "CPO 2026 Test 1",
                        "board": "ssc",
                        "exam": "exam-ssc-sub",
                        "src_file": "ssc-sub-cpo-2026.json",
                        "list_key": "chapter_sets",
                        "kind": "subject",
                        "whats_new": True,
                        "whats_new_title": "CPO 2026",
                        "whats_new_date": "2026-12-15",
                    }
                ],
                "errors": [],
            }

        async def fake_import(items, **kwargs):
            feed = json.loads(store[mmh_sync.FEED_KEY])
            for row in feed["items"]:
                if row["id"] == items[0].id:
                    row["status"] = "imported"
            store[mmh_sync.FEED_KEY] = json.dumps(feed).encode("utf-8")
            return {
                "ok": True,
                "imported": 1,
                "failed": 0,
                "results": [{"id": "CPO-1", "ok": True, "title": "CPO 2026 Test 1", "test_id": "CPO-1"}],
                "stopped_early": False,
            }

        async def fake_admin_ids():
            return {"702252555"}

        async def fake_send(cid, txt, **kwargs):
            sent_tg.append((cid, txt))
            return True

        with patch.object(mmh_sync.b2_storage, "upload_bytes", up), \
             patch.object(mmh_sync.b2_storage, "get_json", get), \
             patch.object(mmh_sync.b2_storage, "purge_cache", purge), \
             patch.object(mmh_sync.b2_storage, "list_keys", listk), \
             patch.object(mmh_sync.mmh_catalog, "check_whats_new", fake_wn), \
             patch.object(mmh_sync.mmh_session, "ensure_valid_session", return_value={"access_token": "tok", "username": "Admin"}), \
             patch("app.routers.mmh_import.import_mmh_items", fake_import), \
             patch.object(mmh_sync.tg, "is_configured", return_value=True), \
             patch.object(mmh_sync.tg, "get_all_admin_chat_ids", fake_admin_ids), \
             patch.object(mmh_sync.tg, "send_message", fake_send):
            out = await mmh_sync.run_whats_new_sync(batch_limit=10, notify_telegram=True)

        self.assertTrue(out["ok"])
        self.assertEqual(out["imported"], 1)
        self.assertEqual(out["remaining_pending"], 0)
        self.assertEqual(len(sent_tg), 1)
        self.assertEqual(sent_tg[0][0], "702252555")
        self.assertIn("CPO 2026 Test 1", sent_tg[0][1])

    async def test_auto_sync_all_pulls_full_catalog_beyond_whats_new(self):
        store: dict[str, bytes] = {}
        imported_ids: list[str] = []

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        async def listk(scope, prefix="", ttl=None):
            return []

        async def fake_wn(known):
            return {"entries": [], "items": [], "errors": []}

        async def fake_full(known):
            return {
                "items": [
                    {
                        "id": "RRB-NTPC-NEW-1",
                        "section": "",
                        "title": "RRB NTPC New Shift 1",
                        "board": "railway",
                        "exam": "ntpcg",
                        "src_file": "ntpcg-data.json",
                        "list_key": "full_mocks",
                        "kind": "full",
                    }
                ],
                "errors": [],
            }

        async def fake_import(items, **kwargs):
            for it in items:
                imported_ids.append(it.id)
            feed = json.loads(store[mmh_sync.FEED_KEY])
            for row in feed["items"]:
                if row["id"] in imported_ids:
                    row["status"] = "imported"
            store[mmh_sync.FEED_KEY] = json.dumps(feed).encode("utf-8")
            return {
                "ok": True,
                "imported": len(items),
                "failed": 0,
                "results": [{"id": "RRB-NTPC-NEW-1", "ok": True, "title": "RRB NTPC New Shift 1"}],
                "stopped_early": False,
            }

        with patch.object(mmh_sync.b2_storage, "upload_bytes", up), \
             patch.object(mmh_sync.b2_storage, "get_json", get), \
             patch.object(mmh_sync.b2_storage, "purge_cache", purge), \
             patch.object(mmh_sync.b2_storage, "list_keys", listk), \
             patch.object(mmh_sync.mmh_catalog, "check_whats_new", fake_wn), \
             patch.object(mmh_sync.mmh_catalog, "check_for_new", fake_full), \
             patch.object(mmh_sync.mmh_session, "ensure_valid_session", return_value={"access_token": "tok", "username": "Admin"}), \
             patch("app.routers.mmh_import.import_mmh_items", fake_import), \
             patch.object(mmh_sync.tg, "is_configured", return_value=False):
            out = await mmh_sync.run_auto_sync(batch_limit=10, notify_telegram=False, sync_mode="all")

        self.assertTrue(out["ok"])
        self.assertEqual(out["sync_mode"], "all")
        self.assertEqual(out["imported"], 1)
        self.assertEqual(imported_ids, ["RRB-NTPC-NEW-1"])

    async def test_auto_sync_skips_feed_items_already_in_b2(self):
        store: dict[str, bytes] = {
            mmh_sync.FEED_KEY: json.dumps({
                "last_check_at": "",
                "items": [
                    {"id": "ALREADY-ADDED", "section": "PART 1", "status": "new"},
                ],
            }).encode("utf-8")
        }
        import_called = {"n": 0}

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        async def listk(scope, prefix="", ttl=None):
            return ["tests/ALREADY-ADDED-part1.json"]

        async def fake_wn(known):
            return {"entries": [], "items": [], "errors": []}

        async def fake_full(known):
            return {"items": [], "errors": []}

        async def fake_import(items, **kwargs):
            import_called["n"] += 1
            return {"ok": True, "imported": 0, "skipped": 0, "failed": 0, "results": []}

        with patch.object(mmh_sync.b2_storage, "upload_bytes", up), \
             patch.object(mmh_sync.b2_storage, "get_json", get), \
             patch.object(mmh_sync.b2_storage, "purge_cache", purge), \
             patch.object(mmh_sync.b2_storage, "list_keys", listk), \
             patch.object(mmh_sync.mmh_catalog, "check_whats_new", fake_wn), \
             patch.object(mmh_sync.mmh_catalog, "check_for_new", fake_full), \
             patch("app.routers.mmh_import.import_mmh_items", fake_import), \
             patch.object(mmh_sync.tg, "is_configured", return_value=False):
            out = await mmh_sync.run_auto_sync(batch_limit=10, notify_telegram=False, sync_mode="all")

        self.assertTrue(out["ok"])
        self.assertEqual(out["imported"], 0)
        self.assertEqual(out["remaining_pending"], 0)
        self.assertEqual(import_called["n"], 0)
        saved_feed = json.loads(store[mmh_sync.FEED_KEY])
        self.assertEqual(saved_feed["items"][0]["status"], "imported")
