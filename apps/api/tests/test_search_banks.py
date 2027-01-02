"""Check the route manifests the offline indexer consumes without contacting storage."""
from pathlib import Path
import runpy

import pytest

banks = runpy.run_path(str(Path(__file__).resolve().parents[3] / "scripts/search_banks.py"))


def test_bank_coverage_excludes_only_directory_and_repeated_exam_views():
    routes = {
        "ssc/best/index": "directory",
        "ssc/best/profit-loss": "best",
        "ssc/exam/cgl": "cgl",
        "railway/topic/discount": "railway",
        "english/grammar/index": "grammar",
    }
    assert dict(banks["question_routes"](routes)) == {
        "ssc/best/profit-loss": "best",
        "railway/topic/discount": "railway",
        "english/grammar/index": "grammar",
    }


def test_best_chapter_uses_mock_ids_without_duplicating_questions():
    data = {
        "name": "Profit and Loss",
        "questions": {"1": {"q": "One"}, "2": {"q": "Two"}, "3": {"q": "Unlisted"}},
        "tests": [{"ids": [2, 1]}, {"ids": ["1"]}],
    }
    title, questions = banks["maths_chapter"]("ssc/best/profit-loss", data)
    assert title == data["name"] and list(questions) == ["2", "1"]
    assert questions["1"] == {"q": "One"}
    data["tests"].append({"ids": [4]})
    with pytest.raises(KeyError):
        banks["maths_chapter"]("ssc/best/profit-loss", data)


def test_topic_chapter_keeps_real_exam_and_year():
    data = {"questions": {"1": {"e": "CHSL"}, "2": {"y": "2024"}},
            "topicTree": [{"name": "Discount", "exams": [
                {"name": "CGL", "years": [{"year": "2025", "mocks": [{"ids": [1, 2]}]}]}
            ]}]}
    assert banks["maths_chapter"]("ssc/topic/discount", data) == (
        "Discount", {"1": {"e": "CHSL", "y": "2025"}, "2": {"e": "CGL", "y": "2024"}}
    )
