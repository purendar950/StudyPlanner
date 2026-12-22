import json
import unittest
from unittest.mock import AsyncMock, patch

from app.services import mmh_session


class SessionStoreTest(unittest.IsolatedAsyncioTestCase):
    async def test_save_load_clear(self):
        store: dict[str, bytes] = {}

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        with patch.object(mmh_session.b2_storage, "upload_bytes", up), \
             patch.object(mmh_session.b2_storage, "get_json", get), \
             patch.object(mmh_session.b2_storage, "purge_cache", purge):
            await mmh_session.save_session("tok", 1999999999, "Purendar")
            got = await mmh_session.load_session()
            self.assertEqual(got, {"access_token": "tok", "expires_at": 1999999999, "username": "Purendar"})
            await mmh_session.clear_session()
            self.assertIsNone(await mmh_session.load_session())

    async def test_login_parses_token(self):
        class R:
            status_code = 200

            def json(self):
                return {"access_token": "a.b.c", "expires_at": 123,
                        "user": {"user_metadata": {"username": "P"}}}

        with patch.object(mmh_session, "_http_post", AsyncMock(return_value=R())):
            out = await mmh_session.mmh_password_login("x@y.com", "pw")
        self.assertEqual(out["username"], "P")
        self.assertEqual(out["expires_at"], 123)

    async def test_login_error_message(self):
        class R:
            status_code = 400

            def json(self):
                return {"error_description": "Invalid login credentials"}

        with patch.object(mmh_session, "_http_post", AsyncMock(return_value=R())):
            with self.assertRaises(ValueError) as cm:
                await mmh_session.mmh_password_login("x@y.com", "bad")
        self.assertIn("Invalid login credentials", str(cm.exception))

    async def test_ensure_valid_session_refreshes_expired_token(self):
        store: dict[str, bytes] = {}

        async def up(bucket, key, raw, ctype):
            store[key] = raw

        async def get(bucket, key, ttl=0):
            if key not in store:
                raise FileNotFoundError(key)
            return json.loads(store[key])

        def purge(prefix=None):
            return 0

        class RefreshResp:
            status_code = 200

            def json(self):
                return {
                    "access_token": "new.jwt.tok",
                    "refresh_token": "rt_rotated",
                    "expires_at": 1999999999,
                    "user": {"user_metadata": {"username": "Purendar"}},
                }

        with patch.object(mmh_session.b2_storage, "upload_bytes", up), \
             patch.object(mmh_session.b2_storage, "get_json", get), \
             patch.object(mmh_session.b2_storage, "purge_cache", purge), \
             patch.object(mmh_session, "_http_post", AsyncMock(return_value=RefreshResp())):
            await mmh_session.save_session("old_tok", 1000, "Purendar", refresh_token="rt_1")
            sess = await mmh_session.ensure_valid_session()
            self.assertIsNotNone(sess)
            self.assertEqual(sess["access_token"], "new.jwt.tok")
            saved = await mmh_session.load_session()
            self.assertEqual(saved["refresh_token"], "rt_rotated")
