import json
import unittest
from unittest.mock import patch

import httpx

from app.services import mmh_user_migrate


class MmhUserMigrateTests(unittest.IsolatedAsyncioTestCase):
    def test_infer_attempts_key_and_timestamps(self):
        self.assertEqual(mmh_user_migrate.infer_attempts_key("NTPCG-25-16-MAR-SHIFT-1", "ntpc"), "ntpcg")
        self.assertEqual(mmh_user_migrate.infer_attempts_key("GROUP-D-2025-1", "ntpc"), "group-d")
        self.assertEqual(mmh_user_migrate.infer_attempts_key("SSC-SUB-25-ENG-NARRATION-part-1", "ssc-sub"), "ssc-sub")
        self.assertEqual(mmh_user_migrate.infer_attempts_key("CGL-2025-12-SEP-SHIFT-1-gk", "cgl"), "cgl")
        self.assertEqual(mmh_user_migrate.infer_attempts_key("imps-atoz-v-A1", "live-test"), "live-test")

        self.assertEqual(
            mmh_user_migrate.parse_mmh_timestamp("2026-09-01 19:03"),
            "2026-09-01T19:03:00+00:00",
        )
        t0 = mmh_user_migrate.parse_mmh_timestamp(None, fallback_offset_index=0, at_no=1)
        t1 = mmh_user_migrate.parse_mmh_timestamp(None, fallback_offset_index=1, at_no=2)
        self.assertLess(t0, t1)
        self.assertTrue(t0.startswith("2026-01-01T"))

    async def test_migrate_attempts_and_saved_idempotent(self):
        stored_attempts = [
            {
                "user_id": "sp-uid-1",
                "quiz_id": "CGL-2025-12-SEP-SHIFT-1-gk",
                "at_no": 1,
            }
        ]
        stored_folders = [{"id": 10, "subject": "ENGLISH", "topic": "All Topic"}]
        stored_saved = [{"quid": "Q1000004840"}]

        async def fake_select(table, select="*", filters=None, order=None, limit=None, offset=None, count_exact=False):
            if table == "profiles":
                return [{"id": "sp-uid-1", "email": "user@example.com", "username": "spuser", "full_name": "SP User"}], None
            if table == "attempts":
                return list(stored_attempts), None
            if table == "saved_folders":
                return list(stored_folders), None
            if table == "saved_questions":
                return list(stored_saved), None
            return [], None

        next_fid = 11

        async def fake_insert(table, payload, upsert=False, ignore_duplicates=False):
            nonlocal next_fid
            if table == "attempts":
                rows = payload if isinstance(payload, list) else [payload]
                inserted = []
                for r in rows:
                    key = (r["user_id"], r["quiz_id"], r["at_no"])
                    if not any((x["user_id"], x["quiz_id"], x["at_no"]) == key for x in stored_attempts):
                        stored_attempts.append(r)
                        inserted.append(r)
                return inserted
            if table == "saved_folders":
                row = dict(payload)
                row["id"] = next_fid
                next_fid += 1
                stored_folders.append(row)
                return [row]
            if table == "saved_questions":
                rows = payload if isinstance(payload, list) else [payload]
                inserted = []
                for r in rows:
                    if not any(x["quid"] == r["quid"] for x in stored_saved):
                        stored_saved.append(r)
                        inserted.append(r)
                return inserted
            return []

        async def fake_b2_get_json(bucket, key, ttl=0):
            if key == "tests/CGL-2025-12-SEP-SHIFT-1.json":
                return {
                    "meta": {"attemptsKey": "cgl", "correct_score": 2},
                    "sections": {"GK": {"questions": [["1", f"Q{i}"] for i in range(25)]}},
                }
            raise FileNotFoundError(key)

        async def fake_login(email, password):
            return {"access_token": "mmh-tok", "expires_at": 9999999999, "username": "Purendar"}

        async def fake_resolve_mmh_auth(mmh_email, mmh_password):
            return {"access_token": "mmh-tok", "mmh_username": "Purendar"}

        def handler(request: httpx.Request) -> httpx.Response:
            u = str(request.url)
            if u.endswith("/at/all/groups"):
                return httpx.Response(200, json={"cgl": "g2", "ntpc": "g7"})
            if u.endswith("/at/cgl/attempted-status"):
                return httpx.Response(200, json={"results": {"CGL-2025-12-SEP-SHIFT-1-gk": {"score": 23}}})
            if u.endswith("/at/ntpc/attempted-status"):
                return httpx.Response(200, json={"results": {"NTPCG-25-16-MAR-SHIFT-1": {"score": 41}}})
            if "/at/cgl/attempts" in u:
                return httpx.Response(
                    200,
                    json={
                        "attempts": [
                            {"atNo": 1, "score": 23, "correct": 13, "wrong": 6, "timeTaken": 375},
                            {"atNo": 2, "score": 25, "correct": 14, "wrong": 5, "timeTaken": 310},
                        ]
                    },
                )
            if "/at/ntpc/attempts" in u:
                return httpx.Response(
                    200,
                    json={"attempts": [{"atNo": 1, "score": 41, "correct": 45, "wrong": 12, "timeTaken": 1800, "createdAt": "2026-09-01 19:03"}]},
                )
            if "/at/cgl/attempt-by-no" in u and "atNo=2" in u:
                return httpx.Response(
                    200,
                    json={
                        "found": True,
                        "atNo": 2,
                        "score": 25,
                        "correct": 14,
                        "wrong": 5,
                        "timeTaken": 310,
                        "responseStream": "1:10|2:15",
                        "sections": {"GK": {"score": 25, "correct": 14, "wrong": 5, "timeTaken": 310}},
                        "createdAt": None,
                    },
                )
            if "/at/ntpc/attempt-by-no" in u:
                return httpx.Response(
                    200,
                    json={
                        "found": True,
                        "atNo": 1,
                        "score": 41,
                        "correct": 45,
                        "wrong": 12,
                        "timeTaken": 1800,
                        "responseStream": "1:5|0:8",
                        "sections": {"General": {"score": 41, "correct": 45, "wrong": 12, "timeTaken": 1800}},
                        "createdAt": "2026-09-01 19:03",
                    },
                )
            if u == mmh_user_migrate.MMH_SAVED_TREE_URL:
                return httpx.Response(
                    200,
                    json={
                        "folders": [[1, "Miscellaneous", "All Topic", 1], [2, "ENGLISH", "All Topic", 1]],
                        "items": [["Q1000004840", 2, 1782310807], ["Q1000007518", 1, 1781234106]],
                    },
                )
            return httpx.Response(404, json={"detail": f"Unhandled {u}"})

        transport = httpx.MockTransport(handler)
        orig_client_cls = mmh_user_migrate.httpx.AsyncClient

        def fake_async_client(*args, **kwargs):
            kwargs["transport"] = transport
            return orig_client_cls(*args, **kwargs)

        with patch.object(mmh_user_migrate.db, "select", fake_select), \
             patch.object(mmh_user_migrate.db, "insert", fake_insert), \
             patch.object(mmh_user_migrate.b2_storage, "get_json", fake_b2_get_json), \
             patch.object(mmh_user_migrate, "_resolve_mmh_auth", fake_resolve_mmh_auth), \
             patch.object(mmh_user_migrate.httpx, "AsyncClient", fake_async_client):
            res1 = await mmh_user_migrate.migrate_mmh_user_data(
                target_email="user@example.com",
                mmh_email="user@example.com",
                mmh_password="secret",
            )
            self.assertEqual(res1["attempts"]["quizzesFound"], 2)
            self.assertEqual(res1["attempts"]["rowsFound"], 3)
            self.assertEqual(res1["attempts"]["skipped"], 1)
            self.assertEqual(res1["attempts"]["inserted"], 2)
            self.assertEqual(res1["attempts"]["failed"], 0)
            self.assertEqual(res1["saved"]["foldersCreated"], 1)
            self.assertEqual(res1["saved"]["inserted"], 1)
            self.assertEqual(res1["saved"]["skipped"], 1)

            cgl2 = next(r for r in stored_attempts if r["quiz_id"] == "CGL-2025-12-SEP-SHIFT-1-gk" and r["at_no"] == 2)
            self.assertEqual(cgl2["total_marks"], 50.0)
            self.assertEqual(cgl2["attempts_key"], "cgl")

            ntpc = next(r for r in stored_attempts if r["quiz_id"] == "NTPCG-25-16-MAR-SHIFT-1")
            self.assertEqual(ntpc["attempts_key"], "ntpcg")
            self.assertEqual(ntpc["created_at"], "2026-09-01T19:03:00+00:00")

            # Re-running skips all 3 attempts & 2 saved questions cleanly
            res2 = await mmh_user_migrate.migrate_mmh_user_data(target_email="user@example.com")
            self.assertEqual(res2["attempts"]["inserted"], 0)
            self.assertEqual(res2["attempts"]["skipped"], 3)
            self.assertEqual(res2["saved"]["inserted"], 0)
            self.assertEqual(res2["saved"]["skipped"], 2)
