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
