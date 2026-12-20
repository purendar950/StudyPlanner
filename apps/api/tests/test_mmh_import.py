import json
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app.routers import mmh_import


class ImportTest(unittest.IsolatedAsyncioTestCase):
    async def test_import_requires_session(self):
        async def no_session():
            return None

        with patch.object(mmh_import.mmh_session, "load_session", no_session):
            with self.assertRaises(HTTPException) as cm:
                await mmh_import.mmh_import(
                    mmh_import.ImportReq(items=[mmh_import.ImportItem(id="T")]),
                    user=type("U", (), {"id": "u", "role": "admin"})(),
                )
        self.assertEqual(cm.exception.status_code, 401)
        self.assertEqual(cm.exception.detail, "MMH_SESSION_EXPIRED")

    async def test_convert_question(self):
        q = {"question": {"en": "Q?", "hi": "प्र?"}, "option_1": {"en": "a"}, "option_2": {"en": "b"},
             "option_3": {"en": "c"}, "option_4": {"en": "d"}, "answer": "2",
             "solution_text": {"en": "sol"}, "topic": "Physics: Motion"}
        out = mmh_import.convert_question(q)
        self.assertEqual(out["answer"], "2")
        self.assertEqual(out["question"]["en"], "Q?")
        self.assertEqual(out["option_2"]["en"], "b")
        self.assertEqual(out["solution_text"]["en"], "sol")
