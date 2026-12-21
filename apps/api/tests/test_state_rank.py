"""Unit tests for State Rank computation inside compute_rank_and_toppers."""
import asyncio

from app.services import attempt_scoring as scoring


def test_compute_rank_and_toppers_includes_state_rank(monkeypatch):
    async def fake_select(table, select="*", filters=None, order=None, limit=None, count_exact=False):
        if table == "attempts":
            if count_exact and filters and "score" in filters and str(filters["score"]).startswith("gt."):
                return ([], 2)  # 2 users higher globally
            if count_exact and filters and "time_taken" in filters:
                return ([], 0)
            if count_exact:
                return ([], 5)
            if order:
                return ([{"username": "Topper", "score": 180, "time_taken": 1500, "correct": 90, "wrong": 0, "sections": {}}], 1)
            return (
                [
                    {"user_id": "u_up_1", "score": 180, "time_taken": 1500, "correct": 90, "wrong": 0},
                    {"user_id": "u_mh_1", "score": 170, "time_taken": 1600, "correct": 85, "wrong": 0},
                    {"user_id": "u_up_me", "score": 150, "time_taken": 1700, "correct": 75, "wrong": 0},
                    {"user_id": "u_up_2", "score": 120, "time_taken": 1800, "correct": 60, "wrong": 0},
                    {"user_id": "u_br_1", "score": 110, "time_taken": 1900, "correct": 55, "wrong": 0},
                ],
                5,
            )
        if table == "question_stats":
            return ([], 0)
        if table == "profiles":
            if filters and filters.get("id") == "eq.u_up_me":
                return ([{"state": "Uttar Pradesh"}], 1)
            if filters and filters.get("state") == "eq.Uttar Pradesh":
                return ([{"id": "u_up_1"}, {"id": "u_up_me"}, {"id": "u_up_2"}], 3)
        return ([], 0)

    monkeypatch.setattr(scoring.db, "select", fake_select)

    res = asyncio.run(
        scoring.compute_rank_and_toppers(
            "cgl-mock-1",
            score=150,
            time_taken=1700,
            full_marks=200,
            at_no=1,
            user_id="u_up_me",
        )
    )

    assert res["rank"] == 3
    assert res["total"] == 5
    assert res["stateName"] == "Uttar Pradesh"
    assert res["stateRank"] == 2
    assert res["stateTotal"] == 3
    assert res["statePercentile"] == "50.00"
