"""Interpret Current Affairs archive filters separately from article keywords."""

import calendar
import re
from dataclasses import dataclass
from datetime import date, timedelta

from app.services.question_finder import _clean, _terms, _TOKEN

# A section's UI label can differ from its indexed title. The article link
# contains the stable section slug and the edition date, even on older indexes.
_SECTIONS = {
    "science-technology": r"(?:sci(?:ence)?\s*(?:and\s*|&\s*)?tech(?:nology)?|science space and defen[cs]e|s\s*&\s*t|tech(?:nology)?)",
    "polity": "polity",
    "appointments": "appointments",
    "economy": "economy",
    "schemes": "schemes",
    "reports-indices": r"reports(?: and indices)?",
    "international": "international",
    "environment": "environment",
    "sports": "sports",
    "awards-honours": r"awards(?: and honours)?",
    "art-culture": r"(?:art and )?culture",
    "books-persons": "persons",
    "places-in-news": "places",
    "important-days": r"(?:important )?days",
}
_SECTIONS = {key: re.compile(r"\b" + pattern + r"\b") for key, pattern in _SECTIONS.items()}
_MONTHS = {name.lower(): i for i in range(1, 13) for name in (calendar.month_name[i], calendar.month_abbr[i])}
_MONTHS["sept"] = 9
_MARKER = re.compile(r"\b(?:current\s*affairs?|news|sci(?:ence)?\s*(?:and\s*|&\s*)?tech(?:nology)?)\b")
_LINK = re.compile(r"[?&]date=(\d{4}-\d\d-\d\d)&article=[a-z]+-\d{4}(?:%3A|:)([a-z-]+)(?:%3A|:)", re.I)
_FILLER = re.compile(r"\b(?:start|read|current\s*affairs?|news|ca|latest|updates?|one\s*liners?|monthly|month wise|full|entire|through|till|until|between)\b")


def normalize(value: str):
    text = re.sub(r"[-‐‑–—,]+", " ", _clean(value))
    return re.sub(r"^not find results? ", "", " ".join(text.split()))


def is_news_request(value: str):
    text = normalize(value)
    return bool(_MARKER.search(text) or re.search(r"\b(?:tech|ca)\b.*\b20\d\d\b", text))


@dataclass(frozen=True)
class NewsFilter:
    section: str
    first: str
    last: str
    terms: list[str]
    months_only: tuple[int, int] | None
    selected: tuple[int, ...] = ()

    def match(self, url: str):
        link = _LINK.search(url)
        if not link or (self.section and link[2] != self.section):
            return None
        # The 1 April edition belongs to March. Match the website's "News of" column.
        day = (date.fromisoformat(link[1]) - timedelta(days=1)).isoformat()
        if self.selected and int(day[5:7]) not in self.selected:
            return None
        if self.months_only and not self.months_only[0] <= int(day[5:7]) <= self.months_only[1]:
            return None
        return day if self.first <= day[:7] <= self.last else None


def parse(value: str):
    text = normalize(value)
    section = ""
    for slug, pattern in _SECTIONS.items():
        if pattern.search(text):
            section = slug
            text = pattern.sub(" ", text)
            break
    tokens = _TOKEN.findall(_FILLER.sub(" ", text))
    months = [_MONTHS[t] for t in tokens if t in _MONTHS]
    years = [t for t in tokens if re.fullmatch(r"20\d\d", t)]
    words = [t for t in tokens if t not in _MONTHS and t not in years and t != "&"]
    # Explicit lists ("Jan and Mar") must not silently include February.
    # Check the original separators because _clean also removes hyphens.
    selected = ()
    if len(months) > 1 and len(set(years)) <= 1 and not re.search(
        r"\b(?:to|through|until|till|between)\b|[-‐‑–—]\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)", value, re.I
    ):
        selected = tuple(months)
        months.sort()
    first = f"{years[0] if years else '0000'}-{months[0] if months else 1:02d}"
    last = f"{years[-1] if years else '9999'}-{months[-1] if months else 12:02d}"
    return NewsFilter(section, first, last, sorted(_terms(words))[:50], (months[0], months[-1]) if months and not years else None, selected)
