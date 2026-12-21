"""Unit tests for YouTube course parsing, note HTML sanitization, and paid gating."""
import unittest
from types import SimpleNamespace

from fastapi import HTTPException

from app.routers import courses as courses_router
from app.services import youtube_course


class YouTubeCourseParserTests(unittest.TestCase):
    def test_extract_youtube_ref(self):
        self.assertEqual(
            youtube_course.extract_youtube_ref(
                "https://www.youtube.com/playlist?list=PL3m-p7hatfDpXCG9VrbS9LKbES-1ZcgOv"
            ),
            ("playlist", "PL3m-p7hatfDpXCG9VrbS9LKbES-1ZcgOv"),
        )
        self.assertEqual(
            youtube_course.extract_youtube_ref("https://youtu.be/dQw4w9WgXcQ?t=12"),
            ("video", "dQw4w9WgXcQ"),
        )
        self.assertEqual(
            youtube_course.extract_youtube_ref("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL3m-p7hatfDpXCG9VrbS9LKbES-1ZcgOv"),
            ("playlist", "PL3m-p7hatfDpXCG9VrbS9LKbES-1ZcgOv"),
        )
        self.assertEqual(youtube_course.extract_youtube_ref("https://example.com/bad"), ("", ""))

    def test_parse_iso_and_clock_duration(self):
        self.assertEqual(youtube_course.parse_iso_duration("PT10H42M36S"), 38556)
        self.assertEqual(youtube_course.parse_iso_duration("PT45S"), 45)
        self.assertEqual(youtube_course.parse_clock_duration("10:42:36"), 38556)
        self.assertEqual(youtube_course.parse_clock_duration("07:42"), 462)

    def test_parse_chapters_skips_links_and_prepends_intro(self):
        desc = "\n".join([
            "Follow us on https://example.com",
            "00:30 - What is Living",
            "08:47 Characteristics and Defining Properties",
            "28:40 https://t.me/spam",
            "30:25 Growth and Reproduction",
            "@handle 32:00 Ignore this",
        ])
        chaps = youtube_course.parse_chapters(desc, duration_sec=3600)
        self.assertEqual([c["title"] for c in chaps], [
            "Intro",
            "What is Living",
            "Characteristics and Defining Properties",
            "Growth and Reproduction",
        ])
        self.assertEqual(chaps[0]["time"], 0)
        self.assertEqual(chaps[1]["time"], 30)

    def test_sanitize_note_html_keeps_timestamp_and_colors(self):
        dirty = '<p><strong data-timestamp="[12:34]" onclick="alert(1)">[12:34]</strong> <span style="color:#34d399;position:fixed">Key</span><script>bad()</script></p>'
        clean = courses_router.sanitize_note_html(dirty)
        self.assertIn('data-timestamp="[12:34]"', clean)
        self.assertIn('style="color:#34d399"', clean)
        self.assertNotIn("onclick", clean)
        self.assertNotIn("<script", clean)

    def test_extract_json_array_and_paid_gate(self):
        raw = '```json\n[{"question":"Q1?","options":["A","B","C","D"],"correctAnswer":2,"explanation":"Because"}]\n```'
        qs = courses_router._extract_json_array(raw)
        self.assertEqual(len(qs), 1)
        self.assertEqual(qs[0]["correctAnswer"], 2)

        free_user = SimpleNamespace(is_paid=False)
        with self.assertRaises(HTTPException) as ctx:
            courses_router._require_paid_pass(free_user, "AI Tutor")
        self.assertEqual(ctx.exception.status_code, 403)
        courses_router._require_paid_pass(SimpleNamespace(is_paid=True), "AI Tutor")


if __name__ == "__main__":
    unittest.main()
