"""Unit tests for YouTube course parsing, transcript cascade, note HTML sanitization, and paid gating."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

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
        dirty = (
            '<h3 style="color:#60a5fa">Topic 1</h3>\n'
            '<blockquote class="sp-note-box sp-note-formula evil-cls" '
            'style="border-left:3px solid #34d399;background-color:rgba(16,185,129,0.08);padding:10px 12px;border-radius:10px">'
            '<p><strong data-timestamp="[12:34]" onclick="alert(1)">[12:34]</strong> '
            '<span style="color:#34d399;position:fixed">Key</span><script>bad()</script></p>'
            '</blockquote>\n'
            '<table class="sp-note-table"><thead><tr><th>Particle</th><th>Charge</th></tr></thead>'
            '<tbody><tr><td>Electron</td><td>−1</td></tr></tbody></table>'
        )
        clean = courses_router.sanitize_note_html(dirty)
        self.assertIn('data-timestamp="[12:34]"', clean)
        self.assertIn("color:#34d399", clean)
        self.assertIn("color:#60a5fa", clean)
        self.assertIn("border-left:3px solid #34d399", clean)
        self.assertIn('class="sp-note-box sp-note-formula"', clean)
        self.assertNotIn("evil-cls", clean)
        self.assertIn("<table class=\"sp-note-table\">", clean)
        self.assertIn("<td>Electron</td><td>−1</td>", clean)
        self.assertNotIn("</h3>\n<blockquote", clean)
        self.assertNotIn("onclick", clean)
        self.assertNotIn("position:fixed", clean)
        self.assertNotIn("<script", clean)

    def test_fix_mojibake_and_normalize_note_html(self):
        from app.routers.ai import fix_mojibake

        # cp1252 mojibake and raw latin-1 C1 control byte mojibake
        self.assertEqual(fix_mojibake("mass â‰ˆ 1 amu"), "mass ≈ 1 amu")
        self.assertEqual(fix_mojibake("mass â\x89\x88 1 amu"), "mass ≈ 1 amu")
        self.assertEqual(fix_mojibake("âˆ’1 charge"), "−1 charge")
        self.assertEqual(fix_mojibake("â\x88\x921 charge"), "−1 charge")
        self.assertEqual(fix_mojibake("परमाणु संरचना ≈ 1 amu"), "परमाणु संरचना ≈ 1 amu")

        raw = "```html\n<section class=\"sp-note-section\"><h3>Atoms</h3><p>See [12:45] mass â‰ˆ 1 amu</p></section>\n```"
        norm = courses_router._normalize_generated_note_html(raw)
        self.assertIn('data-timestamp="[12:45]"', norm)
        self.assertIn("mass ≈ 1 amu", norm)
        self.assertNotIn("```", norm)

    def test_normalize_note_html_rejects_out_of_range_timestamps_and_wraps_tables(self):
        raw = (
            '<section class="sp-note-section">'
            '<div class="sp-note-sec-head"><span class="sp-note-num">4</span>'
            '<h3 class="sp-note-sec-title">Awards</h3>'
            '<strong data-timestamp="[00:03]" class="sp-note-ts">[00:03]</strong></div>'
            '<p>Discussed at [16:20] and bogus [35:00].</p>'
            '<table><thead><tr><th>Award</th><th>Winner</th><th>Year</th></tr></thead>'
            '<tbody><tr><td>Abel</td><td>X</td><td>2025</td></tr></tbody></table>'
            '</section>'
        )
        norm = courses_router._normalize_generated_note_html(raw, min_ts=900, max_ts=1800)
        self.assertNotIn("00:03", norm)
        self.assertNotIn("35:00", norm)
        self.assertIn('data-timestamp="[16:20]"', norm)
        self.assertIn('<div class="sp-note-table-wrap"><table', norm)

    def test_normalize_note_html_snaps_and_guarantees_section_stamps(self):
        raw = (
            '<section class="sp-note-section"><div class="sp-note-sec-head"><span class="sp-note-num">1</span>'
            '<h3 class="sp-note-sec-title">Forces</h3><strong data-timestamp="[12:37]" class="sp-note-ts">[12:37]</strong></div>'
            '<ul><li><strong>Newton:</strong> F = ma.</li></ul></section>'
            '<section class="sp-note-section"><div class="sp-note-sec-head"><span class="sp-note-num">2</span>'
            '<h3 class="sp-note-sec-title">Energy</h3></div><ul><li><strong>KE:</strong> 1/2 m v^2.</li></ul></section>'
        )
        seg = "[12:00] Forces intro\n[12:20] F = ma\n[12:40] Energy\n[13:00] KE formula"
        norm = courses_router._normalize_generated_note_html(raw, min_ts=720, max_ts=840, seg_text=seg)
        # In-range stamp snapped to the nearest real transcript time (12:37 -> 12:40).
        self.assertIn('data-timestamp="[12:40]"', norm)
        # Section 2 had no stamp: an interpolated in-range pill was added.
        self.assertEqual(norm.count('class="sp-note-ts"'), 2)

    def test_normalize_note_html_drops_literal_placeholder_pills(self):
        raw = (
            '<section class="sp-note-section"><div class="sp-note-sec-head"><span class="sp-note-num">1</span>'
            '<h3 class="sp-note-sec-title">Topic</h3><strong data-timestamp="[MM:SS]" class="sp-note-ts">[MM:SS]</strong></div>'
            '<p>Seen at [MM:SS] in lecture.</p></section>'
        )
        norm = courses_router._normalize_generated_note_html(
            raw, min_ts=0, max_ts=600, seg_text="[00:00] Topic\n[05:00] Wrap"
        )
        self.assertNotIn("[MM:SS]", norm)
        self.assertEqual(norm.count('class="sp-note-ts"'), 1)

    def test_split_segment_in_half(self):
        seg = "[10:00] First line\n[12:00] Second line\n[14:00] Third line\n[16:00] Fourth line"
        halves = courses_router._split_segment_in_half(seg, 600, 960)
        self.assertIsNotNone(halves)
        assert halves is not None
        self.assertEqual(len(halves), 2)
        self.assertEqual(halves[0]["startSec"], 600)
        self.assertEqual(halves[0]["endSec"], 720)
        self.assertEqual(halves[1]["startSec"], 840)
        self.assertEqual(halves[1]["endSec"], 960)

    def test_extract_json_array_and_paid_gate(self):
        raw = '```json\n[{"timeStr":"04:15","question":"Q1?","options":["A","B","C","D"],"correctAnswer":2,"explanation":"Because"}]\n```'
        qs = courses_router._extract_json_array(raw)
        self.assertEqual(len(qs), 1)
        self.assertEqual(qs[0]["correctAnswer"], 2)
        self.assertEqual(qs[0]["time"], 255)
        self.assertEqual(qs[0]["timeStr"], "04:15")

        many = json.dumps([
            {"timeStr": f"0{i}:00", "question": f"Question {i}?", "options": ["A", "B"], "correctAnswer": 0}
            for i in range(1, 9)
        ])
        self.assertEqual(len(courses_router._extract_json_array(many, max_items=None)), 8)

        free_user = SimpleNamespace(is_paid=False)
        with self.assertRaises(HTTPException) as ctx:
            courses_router._require_paid_pass(free_user, "AI Tutor")
        self.assertEqual(ctx.exception.status_code, 403)
        courses_router._require_paid_pass(SimpleNamespace(is_paid=True), "AI Tutor")

    def test_pick_caption_track_prefers_manual_over_asr(self):
        tracks = [
            {"languageCode": "hi", "kind": "asr", "baseUrl": "https://yt/hi-asr"},
            {"languageCode": "en", "baseUrl": "https://yt/en-manual"},
            {"languageCode": "fr", "baseUrl": "https://yt/fr-manual"},
        ]
        picked = youtube_course.pick_caption_track(tracks)
        self.assertEqual(picked["baseUrl"], "https://yt/en-manual")

        only_asr = [{"languageCode": "hi", "kind": "asr", "baseUrl": "https://yt/hi-asr"}]
        self.assertEqual(youtube_course.pick_caption_track(only_asr)["baseUrl"], "https://yt/hi-asr")

    def test_parse_json3_transcript_groups_by_20_seconds(self):
        raw = json.dumps({
            "events": [
                {"tStartMs": 1000, "segs": [{"utf8": "Hello "}, {"utf8": "class"}]},
                {"tStartMs": 9000, "segs": [{"utf8": "today we learn algebra."}]},
                {"tStartMs": 26000, "segs": [{"utf8": "Second block starts here."}]},
                {"tStartMs": 3665000, "segs": [{"utf8": "One hour mark."}]},
            ]
        })
        out = youtube_course.parse_json3_transcript(raw)
        lines = out.splitlines()
        self.assertEqual(len(lines), 3)
        self.assertEqual(lines[0], "[00:01] Hello class today we learn algebra.")
        self.assertEqual(lines[1], "[00:26] Second block starts here.")
        self.assertEqual(lines[2], "[1:01:05] One hour mark.")

    def test_slice_transcript_for_prompt_centers_on_timestamp(self):
        lines = [f"[{youtube_course._fmt_stamp(i * 30)}] Segment number {i} explaining topic {i}." for i in range(200)]
        full = "\n".join(lines)
        excerpt = youtube_course.slice_transcript_for_prompt(full, timestamp_sec=3600, max_chars=700)
        self.assertIn("[00:00]", excerpt)
        self.assertIn("[1:00:00]", excerpt)
        self.assertLessEqual(len(excerpt), 700)

        tight = youtube_course.slice_transcript_for_prompt(full, timestamp_sec=3600, max_chars=300)
        self.assertIn("[1:00:00]", tight)
        self.assertLessEqual(len(tight), 300)

    def test_sample_transcript_for_chapters_even_spread(self):
        lines = "\n".join(f"[{youtube_course._fmt_stamp(i * 15)}] Line number {i} content." for i in range(300))
        sampled = youtube_course.sample_transcript_for_chapters(lines, max_chars=1200)
        self.assertIn("[00:00]", sampled)
        self.assertLessEqual(len(sampled), 1200)
        self.assertGreater(len(sampled.splitlines()), 5)

    def test_parse_srv3_xml_transcript(self):
        srv3 = (
            '<?xml version="1.0" encoding="utf-8" ?>'
            '<timedtext format="3"><body>'
            '<p t="1200" d="3000"><s>Polity </s><s>class</s></p>'
            '<p t="25000" d="2000"><s>Article 14</s></p>'
            '</body></timedtext>'
        )
        out = youtube_course._parse_xml_transcript(srv3)
        self.assertEqual(out, "[00:01] Polity class\n[00:25] Article 14")

    def test_parse_chapters_tail_timestamps_and_brackets(self):
        self.assertEqual(youtube_course.parse_clock_duration("[1:01:05]"), 3665)
        desc = "\n".join([
            "1. Scalar & Vector - 05:10",
            "2. Newton Laws (18:45)",
            "Subscribe 22:00",
        ])
        chaps = youtube_course.parse_chapters(desc, duration_sec=3600)
        self.assertEqual([c["time"] for c in chaps], [0, 310, 1125])
        self.assertEqual(chaps[1]["title"], "Scalar & Vector")
        self.assertEqual(chaps[2]["title"], "Newton Laws")

    def test_split_transcript_into_windows(self):
        lines = "\n".join(f"[{youtube_course._fmt_stamp(i * 60)}] Question number {i} explained." for i in range(35))
        wins = youtube_course.split_transcript_into_windows(lines, window_sec=600, max_window_chars=5000)
        self.assertGreaterEqual(len(wins), 3)
        self.assertEqual(wins[0]["startSec"], 0)
        self.assertIn("Question number 0", wins[0]["text"])

    def test_extract_chapters_resilient_handles_truncated_json_and_plain_lines(self):
        truncated = 'Here you go:\n[{"timeStr":"00:00","title":"Intro"},{"timeStr":"08:15","title":"Atoms",},{"timeStr":"15:00"'
        res1 = courses_router._extract_chapters_resilient(truncated, dur=3600)
        self.assertEqual([c["title"] for c in res1], ["Intro", "Atoms"])

        plain = "00:00 - Introduction\n09:30 - Chemical Bonding\n24:00 - Acids and Bases"
        res2 = courses_router._extract_chapters_resilient(plain, dur=3600)
        self.assertEqual(len(res2), 3)
        self.assertEqual(res2[1]["time"], 570)


class AsyncTranscriptCascadeTests(unittest.IsolatedAsyncioTestCase):
    async def test_android_innertube_m4_cascade_with_json3(self):
        youtube_course._META_CACHE.clear()

        class FakeResp:
            def __init__(self, status_code: int, text: str = "", json_data=None):
                self.status_code = status_code
                self.text = text
                self._json = json_data

            def json(self):
                return self._json

        class FakeClient:
            def __init__(self):
                self.calls = []

            async def post(self, url, **kwargs):
                self.calls.append(("POST", url))
                if "/youtubei/v1/player" in url:
                    return FakeResp(
                        200,
                        json_data={
                            "videoDetails": {
                                "title": "Percentage Full Class",
                                "shortDescription": "00:00 Intro\n10:00 Profit Loss",
                                "author": "Math Sir",
                                "lengthSeconds": "3600",
                            },
                            "captions": {
                                "playerCaptionsTracklistRenderer": {
                                    "captionTracks": [
                                        {
                                            "languageCode": "hi",
                                            "kind": "asr",
                                            "baseUrl": "https://www.youtube.com/api/timedtext?v=AbCdEfGhIjK&fmt=srv3",
                                        }
                                    ]
                                }
                            },
                        },
                    )
                return FakeResp(404)

            async def get(self, url, **kwargs):
                self.calls.append(("GET", url))
                if "fmt=json3" in url:
                    return FakeResp(
                        200,
                        text=json.dumps({
                            "events": [
                                {"tStartMs": 2000, "segs": [{"utf8": "Welcome students"}]},
                                {"tStartMs": 30000, "segs": [{"utf8": "CP and SP formula"}]},
                            ]
                        }),
                    )
                return FakeResp(404)

        fake = FakeClient()
        with patch.object(youtube_course.db, "get_client", AsyncMock(return_value=fake)):
            meta = await youtube_course.fetch_video_metadata("AbCdEfGhIjK", include_transcript=True)

        self.assertEqual(meta["title"], "Percentage Full Class")
        self.assertEqual(meta["durationSec"], 3600)
        self.assertEqual(len(meta["chapters"]), 2)
        self.assertIn("[00:02] Welcome students", meta["transcriptPreview"])
        self.assertIn("[00:30] CP and SP formula", meta["transcriptFull"])
        self.assertTrue(any("fmt=json3" in u for _, u in fake.calls))


if __name__ == "__main__":
    unittest.main()
