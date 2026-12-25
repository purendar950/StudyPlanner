"""Offline checks for authorized archive imports. No network or credentials required."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sync_current_affairs import fetch, read_export, sync


def item(edition="2024-12-01", ident="abc123", summary="A test update."):
    return {
        "date": edition,
        "topic_id": "polity",
        "topic_name": "Polity",
        "summary": summary,
        "url": "https://blackbook.co.in/current-affairs/news/example-" + ident,
    }


class SyncTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)

    def snapshot(self):
        return {p.name: p.read_bytes() for p in self.folder.iterdir()}

    def test_merge_replay_rollover_and_late_correction(self):
        nov = item()
        dec = item("2025-01-01", "def456")
        export = {"items": [nov, dec, nov]}
        self.assertEqual(sync(self.folder, [export]), (2, 0))
        old = self.snapshot()
        self.assertEqual(sync(self.folder, [export]), (0, 0))
        self.assertEqual(self.snapshot(), old)
        self.assertEqual(set(old), {"november-2024.json", "december-2024.json", "index.ts"})
        index = old["index.ts"].decode()
        self.assertLess(index.index("december-2024"), index.index("november-2024"))
        update = {"items": [item("2024-11-05", "earlie"), {**nov, "summary": "Corrected."}]}
        self.assertEqual(sync(self.folder, [update]), (1, 1))
        new = self.snapshot()
        self.assertEqual(new["december-2024.json"], old["december-2024.json"])
        month = json.loads(new["november-2024.json"])
        self.assertEqual(month["total"], 2)
        self.assertEqual(month["topics"][0]["items"][1]["summary"], "Corrected.")

    def test_existing_export_format_and_dry_run(self):
        row = item()
        row["read_url"] = row.pop("url")
        doc = {"stats": {"total_items": 1}, "sections": [
            {"id": "t-polity", "topic": "Polity · November 2024", "items": [row]}]}
        self.assertEqual(sync(self.folder, [doc], dry_run=True), (1, 0))
        self.assertFalse(self.snapshot())
        self.assertEqual(list(read_export(doc))[0][0:3], ("November 2024", "polity", "Polity"))

    def test_accepts_pdf_archive_page_links(self):
        row = {**item("2025-04-02"),
               "url": "https://blackbook.co.in/current-affairs/pdf/blackbook-current-affairs-april-2025-english-detailed.pdf#page=2"}
        self.assertEqual(sync(self.folder, [{"items": [row]}]), (1, 0))
        month = json.loads((self.folder / "april-2025.json").read_text())
        self.assertEqual(month["total"], 1)
        self.assertEqual(month["topics"][0]["items"][0]["url"], row["url"])

    def test_rejects_incomplete_or_unsafe_payload_before_writing(self):
        sync(self.folder, [{"items": [item()]}])
        before = self.snapshot()
        for bad in (
            {"months": [{"days": [{"n": 20}]}]},
            {"months": []},
            {"total": 2, "items": [item()]},
            {"items": [item(), item(summary="Conflict")]},
            {"items": [item("2024-11-31")]},
            {"items": [item("2024-11-30")]},
            {"items": [{**item(), "url": "javascript:alert(1)"}]},
            {"items": [{**item(), "url": "https://blackbook.co.in/current-affairs/pdf/blackbook-current-affairs-april-2025-english-detailed.pdf#page=0"}]},
            {"items": [{**item(), "weight": 9}]},
            {"items": [{**item(), "summary": " "}]},
        ):
            with self.assertRaises(ValueError):
                sync(self.folder, [{"items": [item(ident="new000")]}, bad])
            self.assertEqual(before, self.snapshot())

    @patch.dict("os.environ", {"BLACKBOOK_FEED_URL": "https://feed.example.org/editions",
                               "BLACKBOOK_FEED_TOKEN": "test-token"})
    @patch("urllib.request.build_opener")
    def test_feed_fetch(self, opener):
        response = opener.return_value.open.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = json.dumps({"items": [item()]}).encode()
        self.assertEqual(sync(self.folder, [fetch()]), (1, 0))
        request = opener.return_value.open.call_args.args[0]
        self.assertEqual(request.get_header("Authorization"), "Bearer test-token")


if __name__ == "__main__":
    unittest.main()
