# Current affairs archive

StudyPlanner reads the same monthly archive for Daily, One-liner, Monthly,
search and daily quiz counts. Each article needs a stable public Blackbook news
link, a complete English summary, a topic and an **edition date**. The edition
published on 1 December belongs to 30 November's news month.

## Direct links

**Latest on Blackbook** opens the publisher's current edition. The calendar
links missing days to the publisher from the first archived date through the
scheduled 06:00 IST edition. Links marked ↗ open externally. November 2026 is archived from Blackbook in the local archive.
These links need no feed, token or scheduled GitHub job. The date changes on
the device clock and does not confirm publication. If an edition is later
imported, its calendar entry automatically uses StudyPlanner's reader.

## PDF archive

Months from April 2025 through September 2026 were transcribed from Blackbook's
official monthly Detailed Edition PDFs (no per-article news permalinks exist for
them). Each item links to its page in the English detailed PDF
(`…-english-detailed.pdf#page=N`), and its `date` is the **edition date**: one
day after the news date printed in the PDF. Items whose PDF headline gives only
a month (for example "Jul 2025") are dated to the last day of that month's news,
so their edition date falls on the 1st of the next month. The PDF month label is
still the news month, matching the October–December 2026 web archives.

## Automatic imports

Use a JSON export authorized for publication in the **public** StudyPlanner
repository. In GitHub Actions repository secrets, set `BLACKBOOK_FEED_URL` to
the direct HTTPS export URL. For bearer authentication, add
`BLACKBOOK_FEED_TOKEN` separately. Never commit credentials or signed URLs.
The feed must return the full JSON in one response (no sign-in page, redirects,
or pagination). A rolling export covering recent days lets the importer catch
up after a delayed run. Use an archive export to fill older gaps.

The **Current affairs sync** workflow checks the archive at 06:17 and 12:17 IST
daily. GitHub may delay scheduled runs. Without a URL the job reports that
import is skipped. Use **Run workflow** with **dry_run** to preview counts.
A normal run publishes changed data and the generated month index to main.
There is no separate B2 catalog upload. A source outage leaves the last
published data intact.

## File imports

Run these from the repository root with Python 3.12 or later.

```sh
python scripts/sync_current_affairs.py --file /path/to/export.json --dry-run
python scripts/sync_current_affairs.py --file /path/to/export.json
python scripts/sync_current_affairs.py --check
python scripts/test_sync_current_affairs.py
```

Repeat `--file` for multiple exports. Review the resulting changes under
`apps/web/src/data/current-affairs/monthly/` before committing. Do not check
in source files containing private data. Importing a local file once does
not give GitHub access to future editions.

The importer accepts the existing monthly JSON schema (`topics[].items[]`),
the grouped export (`sections[].items[]` with `read_url`), arrays of those
documents, a `months` array of full exports, or daily records in this form.

```json
{
  "date": "2026-12-09",
  "items": [
    {
      "topic_id": "international",
      "topic_name": "International",
      "summary": "Example of a licensed one-line update.",
      "url": "https://blackbook.co.in/current-affairs/news/example-abc123",
      "weight": 2
    }
  ]
}
```

Dates may be ISO or English, e.g. `9 December 2026`. Individual row dates
override the daily date. Optional revision weights are 1, 2 or 3. Article IDs
are the last six characters of the public news permalink. Replays are safe.
Changed summaries update existing records. Conflicting identities, invalid
dates, incomplete counts and index-only documents fail validation. Omission
never removes an article. The importer only publishes the selected news
fields, not attachments, credentials or unrelated export metadata.
