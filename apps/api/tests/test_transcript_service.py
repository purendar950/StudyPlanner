import unittest
from unittest.mock import patch

from app.services import youtube_course


class _Resp:
    def __init__(self, status_code=200, data=None):
        self.status_code = status_code
        self._data = data or {}

    def json(self):
        return self._data


class _FakeClient:
    def __init__(self, resp):
        self.resp = resp
        self.calls = []

    async def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append((url, params, headers))
        return self.resp


class _Settings:
    transcript_service_url = "https://tunnel.example.com"
    transcript_service_key = "sekret"


class TranscriptServiceTests(unittest.IsolatedAsyncioTestCase):
    async def test_returns_transcript_and_sends_key(self):
        client = _FakeClient(_Resp(200, {"video": "x", "lang": "hi", "transcript": "[00:00] hello"}))
        with patch.object(youtube_course, "get_settings", lambda: _Settings()):
            out = await youtube_course._fetch_transcript_via_service("JC71uACr8L4", client)
        self.assertEqual(out, "[00:00] hello")
        url, params, headers = client.calls[0]
        self.assertTrue(url.endswith("/transcript"))
        self.assertEqual(params["video"], "JC71uACr8L4")
        self.assertEqual(headers.get("X-Api-Key"), "sekret")

    async def test_non_200_and_unset(self):
        client = _FakeClient(_Resp(404, {"error": "no subtitles"}))
        with patch.object(youtube_course, "get_settings", lambda: _Settings()):
            self.assertEqual(await youtube_course._fetch_transcript_via_service("x"*11, client), "")

        class NoSettings:
            transcript_service_url = ""
            transcript_service_key = ""
        client2 = _FakeClient(_Resp(200, {"transcript": "should not be called"}))
        with patch.object(youtube_course, "get_settings", lambda: NoSettings()):
            self.assertEqual(await youtube_course._fetch_transcript_via_service("x"*11, client2), "")
            self.assertEqual(client2.calls, [])
