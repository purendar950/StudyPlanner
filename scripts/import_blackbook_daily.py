"""Fetch new Blackbook daily editions and emit sync-format exports.

The GitHub workflow runs this daily: every edition date after the last one
already stored in the monthly archive is requested from the publisher, and
each published edition is written as a JSON export that
``sync_current_affairs.py --file`` merges into the archive. Unpublished
dates (404, e.g. Sundays Blackbook skips) are skipped; a blocked or
unexpected response fails loudly instead of silently importing nothing.
"""
from __future__ import annotations

import argparse
import calendar
import html as html_module
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ARCHIVE = Path(__file__).resolve().parents[1] / "apps/web/src/data/current-affairs/monthly"
BASE = "https://blackbook.co.in/current-affairs"
IST = timezone(timedelta(hours=5, minutes=30))
USER_AGENT = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"
)
# Blackbook edition ``data-eid`` topic prefixes -> archive topic slugs
# (verified against the topic chips on published edition pages).
TOPIC_MAP = {
    "polity": "polity",
    "appointments": "appointments",
    "economy": "economy",
    "schemes": "schemes",
    "reports": "reports-indices",
    "international": "international",
    "scitech": "science-technology",
    "environment": "environment",
    "sports": "sports",
    "awards": "awards-honours",
    "culture": "art-culture",
    "persons": "books-persons",
    "places": "places-in-news",
    "days": "important-days",
}
ARTICLE_BLOCK = re.compile(
    r'<article[^>]*data-eid="([a-z]+)-\d{6}-[^"]*"[^>]*>(.*?)</article>', re.S
)
HEADLINE = re.compile(r'<h2 class="big"><a href="([^"]+)">(.*?)</a>', re.S)
SUMMARY = re.compile(r'<p class="summary">(.*?)</p>', re.S)
CHIP = re.compile(r'<span class="chip imp-([ABC])">(.*?)</span>', re.S)
NEWS_URL = re.compile(r"^/current-affairs/news/[a-z0-9-]+-[a-z0-9]{6}$")
WEIGHTS = {"A": 3, "B": 2, "C": 1}


class BlockedError(RuntimeError):
    pass


def clean_text(raw: str) -> str:
    text = re.sub(r"<[^>]+>", " ", raw)
    return re.sub(r"\s+", " ", html_module.unescape(text)).strip()


def label(day: date) -> str:
    return f"{calendar.month_name[day.month]} {day.year}"


def edition_url(day: date) -> str:
    return f"{BASE}/{day.day}-{calendar.month_name[day.month].lower()}-{day.year}"


def fetch_page(url: str) -> str | None:
    """Return the edition HTML, None when the edition is not published (404)."""
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-IN,en;q=0.9",
    }
    request = urllib.request.Request(url, headers=headers)
    last_error: Exception | None = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                require_status = response.status
                body = response.read().decode("utf-8", "replace")
            if require_status != 200:
                raise BlockedError(f"Expected HTTP 200 from {url}, got {require_status}")
            return body
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            last_error = exc
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = exc
        if attempt < 2:
            time.sleep(5 * (attempt + 1))
    raise BlockedError(f"Edition page unreachable or blocked: {url} ({last_error})")


def parse_edition(page: str, edition: date) -> list[dict]:
    """Extract summary items from one published daily edition page."""
    items: list[dict] = []
    for block in ARTICLE_BLOCK.finditer(page):
        prefix, body = block.group(1), block.group(2)
        slug = TOPIC_MAP.get(prefix)
        if slug is None:
            raise BlockedError(f"Unknown Blackbook topic prefix {prefix!r} on {edition_url(edition)}")
        headline = HEADLINE.search(body)
        summary_match = SUMMARY.search(body)
        if not headline or not summary_match:
            continue
        href = html_module.unescape(headline.group(1)).strip()
        if not NEWS_URL.match(href):
            continue
        summary = clean_text(summary_match.group(1))
        if not summary:
            continue
        item = {
            "date": edition.isoformat(),
            "slug": slug,
            "url": "https://blackbook.co.in" + href,
            "summary": summary,
        }
        chip = CHIP.search(body)
        if chip:
            item["weight"] = WEIGHTS[chip.group(1)]
            chip_name = clean_text(chip.group(2)).split("·")[0].strip()
            if chip_name:
                item["chip_name"] = chip_name
        items.append(item)
    return items


ARTICLE_ID = re.compile(r"https://blackbook\.co\.in/current-affairs/news/[a-z0-9-]+-([a-z0-9]{6})$")


def article_id(url: str) -> str | None:
    match = ARTICLE_ID.match(url or "")
    return match.group(1) if match else None


def filter_new(items: list[dict], known_ids: set[str]):
    """Drop items already stored under an earlier edition.

    Blackbook re-carries developing stories in later editions under the same
    article URL; the sync script refuses to move a stored article to a new
    date, so duplicates are skipped (the first edition keeps the article).
    """
    fresh, skipped = [], []
    for item in items:
        ident = article_id(item["url"])
        if ident is not None and ident in known_ids:
            skipped.append(ident)
        else:
            fresh.append(item)
    return fresh, skipped


def stored_state(folder: Path):
    """Return (last stored edition date, {topic slug: name}, {stored article IDs})."""
    last: date | None = None
    names: dict[str, str] = {}
    known_ids: set[str] = set()
    for path in sorted(folder.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf8"))
        for topic in data.get("topics", []):
            slug = topic["id"].removeprefix("t-")
            names.setdefault(slug, topic["name"].split(" · ")[0])
            for item in topic.get("items", []):
                ident = article_id(item.get("url") or "")
                if ident:
                    known_ids.add(ident)
                try:
                    day = datetime.strptime(item["date"].strip(), "%d %B %Y").date()
                except (ValueError, KeyError, AttributeError):
                    continue
                if last is None or day > last:
                    last = day
    return last, names, known_ids


def to_exports(items: list[dict], names: dict[str, str]) -> dict[str, dict]:
    """Group edition items into sync exports, one file per news month."""
    months: dict[str, dict] = {}
    for item in items:
        edition = date.fromisoformat(item["date"])
        month = label(edition - timedelta(days=1))
        doc = months.setdefault(month, {"month": month, "topics": []})
        slug = item["slug"]
        block = next((b for b in doc["topics"] if b["id"] == slug), None)
        if block is None:
            block = {
                "id": slug,
                "name": names.get(slug) or item.get("chip_name") or slug.replace("-", " ").title(),
                "items": [],
            }
            doc["topics"].append(block)
        row = {"date": item["date"], "url": item["url"], "summary": item["summary"]}
        if "weight" in item:
            row["weight"] = item["weight"]
        block["items"].append(row)
    for doc in months.values():
        for block in doc["topics"]:
            block["count"] = len(block["items"])
        doc["total"] = sum(b["count"] for b in doc["topics"])
    return months


def collect(folder: Path, today: date, out: Path) -> int:
    last, names, known_ids = stored_state(folder)
    if last is None:
        raise BlockedError(f"No stored editions found under {folder}")
    print(f"Last stored edition: {last.isoformat()}")
    if last >= today:
        print("Archive is up to date; no new edition dates to check.")
        return 0
    collected: list[dict] = []
    day = last + timedelta(days=1)
    while day <= today:
        url = edition_url(day)
        page = fetch_page(url)
        if page is None:
            print(f"{day.isoformat()}: not published yet (404), skipped.")
        else:
            items = parse_edition(page, day)
            title = re.search(r"<title>(.*?)</title>", page, re.S)
            if not items and title and "not found" in clean_text(title.group(1)).lower():
                print(f"{day.isoformat()}: not published yet (404 page), skipped.")
                items = []
            elif not items:
                raise BlockedError(
                    f"No items parsed from {url}; publisher markup may have changed or a bot check intervened."
                )
            if items:
                fresh, skipped = filter_new(items, known_ids)
                for ident in skipped:
                    print(f"{day.isoformat()}: skipped already-stored article {ident}.")
                print(f"{day.isoformat()}: {len(items)} updates fetched, {len(fresh)} new.")
                collected.extend(fresh)
        day += timedelta(days=1)
    if not collected:
        print("No new editions published since the last stored edition.")
        return 0
    out.mkdir(parents=True, exist_ok=True)
    for month, doc in to_exports(collected, names).items():
        name = "export-" + month.lower().replace(" ", "-") + ".json"
        (out / name).write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
        print(f"Wrote {name}: {doc['total']} updates for news month {month}.")
    return len(collected)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="Directory for sync export JSON files")
    parser.add_argument("--today", type=date.fromisoformat, default=None,
                        help="Edition-date upper bound (default: today in IST)")
    args = parser.parse_args()
    today = args.today or datetime.now(IST).date()
    try:
        collect(ARCHIVE, today, args.out)
    except (BlockedError, ValueError, OSError) as exc:
        print(f"Daily Blackbook import failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
