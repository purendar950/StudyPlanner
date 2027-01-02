"""Unit tests for YouTube course parsing, transcript cascade, note HTML sanitization, and paid gating."""
import importlib.util
import json
import re
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
import httpx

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

    def test_missing_section_stamp_lies_between_neighbours(self):
        sec = '<section class="sp-note-section"><h3>T</h3>{}<p>x</p></section>'
        pill = '<strong data-timestamp="[{0}]" class="sp-note-ts">[{0}]</strong>'
        raw = sec.format(pill.format("10:00")) + sec.format("") + sec.format(pill.format("12:00"))
        seg = "\n".join(f"[{m:02d}:00] line" for m in range(0, 15))
        norm = courses_router._normalize_generated_note_html(raw, min_ts=0, max_ts=840, seg_text=seg)
        self.assertEqual(re.findall(r'data-timestamp="\[([^\]]+)', norm), ["10:00", "11:00", "12:00"])

    def test_no_transcript_keeps_only_chapter_times(self):
        raw = (
            '<section class="sp-note-section"><h3>A</h3><strong data-timestamp="[05:00]">[05:00]</strong></section>'
            '<section class="sp-note-section"><h3>B</h3><strong data-timestamp="[07:13]">[07:13]</strong></section>'
        )
        norm = courses_router._normalize_generated_note_html(raw, allowed_secs={0, 300}, fill_missing=False)
        self.assertEqual(re.findall(r'data-timestamp="\[([^\]]+)', norm), ["05:00"])

    def test_repair_hour_minute_stamps(self):
        old_helper = "\n".join(f"[{m // 60:02d}:{m % 60:02d}] line {m} {i}" for m in range(90) for i in range(3))
        for duration in (5400, 0):
            fixed = youtube_course.repair_hour_minute_stamps(old_helper, duration)
            self.assertIn("[12:20] line 12 1", fixed)
            self.assertIn("[1:15:40] line 75 2", fixed)

    def test_repair_leaves_real_minute_second_stamps_alone(self):
        for step, duration in ((20, 3000), (20, 0), (1, 60), (30, 50)):
            tx = youtube_course.format_transcript_segments([(s, f"w{s}") for s in range(0, duration or 3000, step)])
            self.assertEqual(youtube_course.repair_hour_minute_stamps(tx, duration), tx)

    def test_phone_helper_writes_minutes_and_seconds(self):
        path = Path(__file__).resolve().parents[3] / "scripts" / "transcript_server.py"
        spec = importlib.util.spec_from_file_location("transcript_server", path)
        helper = importlib.util.module_from_spec(spec)
        with tempfile.TemporaryDirectory() as tmp, patch.dict("os.environ", {"TRANSCRIPT_CACHE": tmp}):
            spec.loader.exec_module(helper)
        vtt = "WEBVTT\n\n00:12:34.000 --> 00:12:36.000\nfirst\n\n01:02:03.000 --> 01:02:05.000\nsecond\n"
        self.assertEqual(helper.parse_vtt(vtt), "[12:34] first\n[1:02:03] second")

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


class CourseListTests(unittest.IsolatedAsyncioTestCase):
    async def test_progress_and_next_lecture(self):
        rows = {
            "course_enrollments": [{"id": "e1", "title": "Polity"}, {"id": "e2", "title": "Empty"}],
            "course_videos": [
                {"enrollment_id": "e1", "youtube_video_id": "a", "duration_sec": 60, "completed": True},
                {"enrollment_id": "e1", "youtube_video_id": "b", "duration_sec": 30, "completed": False},
            ],
        }
        with patch.object(courses_router.db, "select", AsyncMock(side_effect=lambda table, **_: (rows[table], None))):
            out = await courses_router.list_courses(user=SimpleNamespace(id="u1"))
        self.assertEqual([c["progressPct"] for c in out], [50, 0])
        self.assertEqual(out[0]["nextVideoId"], "b")
        self.assertEqual((out[0]["resumeLecture"], out[0]["resumeVideoId"]), (2, "b"))
        self.assertIsNone(out[1]["resumeLecture"])
        self.assertIsNone(out[1]["resumeVideoId"])

    async def test_resume_respects_last_unfinished_lecture_in_playlist_order(self):
        rows = {
            "course_enrollments": [
                {"id": "skipped", "last_video_id": "c"},
                {"id": "missing", "last_video_id": "removed"},
                {"id": "finished", "last_video_id": "b"},
                {"id": "review", "last_video_id": "b"},
            ],
            "course_videos": [
                {"enrollment_id": eid, "youtube_video_id": vid, "completed": eid == "review" or vid == "b"}
                for vid in ("a", "b", "c")
                for eid in ("skipped", "missing", "finished", "review")
            ],
        }
        select = AsyncMock(side_effect=lambda table, **_: (rows[table], None))
        with patch.object(courses_router.db, "select", select):
            out = await courses_router.list_courses(user=SimpleNamespace(id="u1"))
        self.assertEqual(select.await_count, 2)
        self.assertEqual([c["nextVideoId"] for c in out], ["a"] * 4)
        self.assertEqual(
            [(c["resumeLecture"], c["resumeVideoId"]) for c in out],
            [(3, "c"), (1, "a"), (1, "a"), (1, "a")],
        )

    async def test_database_failure_is_not_an_empty_list(self):
        failing = AsyncMock(side_effect=httpx.ConnectError("down"))
        with patch.object(courses_router.db, "select", failing), self.assertRaises(HTTPException) as ctx:
            await courses_router.list_courses(user=SimpleNamespace(id="u1"))
        self.assertEqual(ctx.exception.status_code, 503)


class CompleteNotesPromptTests(unittest.IsolatedAsyncioTestCase):
    TRANSCRIPT = "[00:00] Article 14 is equality before law\n[16:00] Article 21 is right to life"
    PART_ONE = (
        '<section class="sp-note-section"><div class="sp-note-sec-head"><span class="sp-note-num">1</span>'
        '<h3 class="sp-note-sec-title">Article 14</h3></div>'
        "<ul><li>Equality before law, 10<sup>2</sup> cases</li></ul></section>"
    )

    async def _generate(self, replies, **req):
        requests = []

        async def fake_chat(ai_req, user):
            requests.append(ai_req)
            return replies[len(requests) - 1]

        self.delete = AsyncMock()
        with (
            patch.object(courses_router, "_require_paid_pass"),
            patch.object(courses_router, "_ensure_course_owner", AsyncMock()),
            patch.object(courses_router, "enforce_rate_limit", AsyncMock()),
            patch.object(courses_router.db, "select", AsyncMock(return_value=([], 0))),
            patch.object(courses_router.db, "delete", self.delete),
            patch.object(
                youtube_course,
                "fetch_video_metadata",
                AsyncMock(return_value={"title": "Polity", "description": "PROMO TEXT", "durationSec": 1800}),
            ),
            patch.object(courses_router, "ai_chat", fake_chat),
        ):
            res = await courses_router.generate_complete_video_notes(
                "enr",
                "AbCdEfGhIjK",
                courses_router.CourseNotesGenReq(transcript=self.TRANSCRIPT, localOnly=True, **req),
                user=SimpleNamespace(id="u1"),
            )
        return res, [r.messages[-1].content for r in requests]

    async def test_summary_uses_full_notes_and_not_description(self):
        res, prompts = await self._generate(
            [{"reply": '<section class="sp-note-summary"><ul><li>Equality</li></ul></section>'}],
            chunkIndex=2, sectionOffset=2, finalize=True, existingHtml=self.PART_ONE,
        )
        self.assertIn("- Equality before law, 10^2 cases", prompts[0])
        self.assertNotIn("PROMO TEXT", prompts[0])
        self.assertIn("sp-note-summary", res["contentHtml"])

    async def test_later_part_sees_previous_sections_and_language(self):
        _, prompts = await self._generate(
            [{"reply": self.PART_ONE}],
            chunkIndex=1, sectionOffset=2, existingHtml=self.PART_ONE, language="hindi",
        )
        self.assertIn("Sections Already Written:\n- Article 14", prompts[0])
        self.assertIn("Equality before law", prompts[0])
        self.assertIn("Devanagari", prompts[0])

    async def test_old_phone_transcript_gives_real_lecture_times(self):
        tx = "\n".join(f"[00:{m:02d}] minute {m}" for m in range(30) for _ in range(3))
        reply = self.PART_ONE.replace("</h3>", '</h3><strong data-timestamp="[12:00]">[12:00]</strong>')
        with patch.object(self, "TRANSCRIPT", tx):
            res, prompts = await self._generate([{"reply": reply}])
        self.assertIn("[12:00] minute 12", prompts[0])
        self.assertIn('data-timestamp="[12:00]"', res["contentHtml"])

    async def test_first_part_keeps_account_copy_and_wraps_loose_html(self):
        res, prompts = await self._generate([{"reply": "<h3>Article 14</h3><ul><li>Equality</li></ul>"}])
        self.delete.assert_not_awaited()
        self.assertNotIn("Already Written", prompts[0])
        self.assertIn('<section class="sp-note-section"><h3>', res["contentHtml"])

    async def test_split_segment_passes_first_half_to_second(self):
        tx = "[00:00] Article 14 is equality\n[00:30] Article 21 is life"
        _, prompts = await self._generate_with(tx)
        self.assertEqual(len(prompts), 3)
        self.assertNotIn("Already Written", prompts[1])
        self.assertIn("Sections Already Written:\n- Article 14", prompts[2])

    async def _generate_with(self, transcript):
        with patch.object(self, "TRANSCRIPT", transcript):
            return await self._generate(
                [{"reply": "x", "finish_reason": "length"}, {"reply": self.PART_ONE}, {"reply": self.PART_ONE}]
            )

    async def test_transcript_without_times_never_gets_timestamps(self):
        reply = self.PART_ONE.replace("</h3>", '</h3><strong data-timestamp="[00:00]">[00:00]</strong>')
        with patch.object(self, "TRANSCRIPT", "Article 14 is equality before law\nArticle 21 is right to life"):
            res, prompts = await self._generate([{"reply": reply}])
        self.assertIn("This transcript has no times", prompts[0])
        self.assertNotIn("data-timestamp", res["contentHtml"])
        self.assertEqual(res["coverageLabel"], "Part 1 of 1")

    async def test_resume_refuses_a_different_or_missing_transcript(self):
        part = {"chunkIndex": 1, "sectionOffset": 2, "existingHtml": self.PART_ONE}
        res, _ = await self._generate([{"reply": self.PART_ONE}], expectedChunks=2, **part)
        self.assertTrue(res["ok"])
        for transcript, status in (("[00:00] Something else", 409), ("", 503)):
            with patch.object(self, "TRANSCRIPT", transcript), self.assertRaises(HTTPException) as ctx:
                await self._generate([], expectedChunks=2, **part)
            self.assertEqual(ctx.exception.status_code, status)

    def test_note_text_budget_covers_late_sections(self):
        html_in = "".join(f"<section><h3>Topic {i}</h3><p>{'word ' * 500}</p></section>" for i in range(10))
        text = courses_router._note_html_to_text(html_in, 2000)
        self.assertLessEqual(len(text), 2100)
        self.assertIn("Topic 9", text)


if __name__ == "__main__":
    unittest.main()
