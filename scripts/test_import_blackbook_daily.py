"""Offline checks for the daily Blackbook importer. No network required."""
import unittest
from datetime import date

from import_blackbook_daily import BlockedError, edition_url, filter_new, parse_edition, to_exports

PAGE = """
<article class="card rcard ucard" id="u-abc123" data-eid="scitech-202612-drdo-trials">
 <div class="row"><span class="chip imp-A">Science, Space and Defence · 🔥 3× Must-know</span></div>
 <h2 class="big"><a href="/current-affairs/news/drdo-trials-abc123">DRDO completes trials</a></h2>
 <p class="summary">DRDO &amp; the Navy completed deep dive trials in the Arabian Sea.</p>
</article>
<article class="card rcard ucard" id="u-def456" data-eid="days-202612-good-governance-day">
 <div class="row"><span class="chip imp-B">Important Days · 🔥 2× Important</span></div>
 <h2 class="big"><a href="/current-affairs/news/good-governance-day-def456">Good Governance Day observed</a></h2>
 <p class="summary">Good Governance Day was observed on 25 December 2026.</p>
</article>
"""


class ParseTests(unittest.TestCase):
    def test_maps_topics_weights_and_urls(self):
        items = parse_edition(PAGE, date(2026, 12, 26))
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["slug"], "science-technology")
        self.assertEqual(items[0]["weight"], 3)
        self.assertEqual(items[0]["date"], "2026-12-26")
        self.assertEqual(
            items[0]["url"],
            "https://blackbook.co.in/current-affairs/news/drdo-trials-abc123",
        )
        self.assertIn("DRDO & the Navy", items[0]["summary"])
        self.assertEqual(items[1]["slug"], "important-days")
        self.assertEqual(items[1]["weight"], 2)

    def test_unknown_topic_prefix_fails_loudly(self):
        page = PAGE.replace("scitech-202612", "mystery-202612")
        with self.assertRaises(BlockedError):
            parse_edition(page, date(2026, 12, 26))

    def test_no_articles_parses_to_empty(self):
        self.assertEqual(parse_edition("<html><title>Page not found</title></html>", date(2026, 12, 27)), [])

    def test_filter_new_drops_recarried_articles(self):
        items = parse_edition(PAGE, date(2026, 12, 26))
        fresh, skipped = filter_new(items, {"abc123"})
        self.assertEqual([i["slug"] for i in fresh], ["important-days"])
        self.assertEqual(skipped, ["abc123"])

    def test_edition_url_and_news_month_grouping(self):
        self.assertEqual(edition_url(date(2026, 12, 26)), "https://blackbook.co.in/current-affairs/26-december-2026")
        items = parse_edition(PAGE, date(2026, 12, 26)) + parse_edition(PAGE, date(2027, 1, 1))
        docs = to_exports(items, {"science-technology": "Science, Space and Defence"})
        # 26 Dec edition and 1 Jan edition both carry December 2026 news.
        self.assertEqual(set(docs), {"December 2026"})
        doc = docs["December 2026"]
        self.assertEqual(doc["total"], 4)
        by_id = {b["id"]: b for b in doc["topics"]}
        self.assertEqual(by_id["science-technology"]["name"], "Science, Space and Defence")
        self.assertEqual(by_id["science-technology"]["count"], 2)
        self.assertEqual(by_id["important-days"]["name"], "Important Days")


if __name__ == "__main__":
    unittest.main()
