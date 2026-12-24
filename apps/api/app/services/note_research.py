"""Supplementary Keenable web context for AI-generated lecture notes."""
from __future__ import annotations

from app.services import keenable

WEB_RESEARCH_RULE = (
    "WEB RESEARCH RULE: The optional web reference context below is for fact-checking only. "
    "Use it ONLY to disambiguate or correct unclear names, spellings, dates, numbers, awards or formulas "
    "taught in the lecture. NEVER introduce new exam topics, examples, sections or facts not taught, "
    "never reorder or add to the lecture's strict chronology, and keep all timestamps "
    "exclusively from the transcript (never from web pages). If the web context conflicts with the "
    "teacher, follow the teacher and mark the detail \"[verify]\"."
)


async def note_web_context(title: str, segment_label: str, seg_text: str, enabled: bool) -> str:
    """Look up concise reference snippets for one transcript window, or '' if off/unavailable."""
    if not enabled:
        return ""
    query, objective = keenable.build_research_query(title, segment_label, seg_text)
    results = await keenable.search_web(query, objective=objective, max_results=3)
    return keenable.format_web_context(results, max_chars=1500)


def append_web_context(prompt: str, web_context: str) -> str:
    """Attach verified web context plus chronology guardrails to a note prompt."""
    if not web_context:
        return prompt
    return f"{prompt}\n\n{web_context}\n\n{WEB_RESEARCH_RULE}"
