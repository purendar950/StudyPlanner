from datetime import date

from app.services import planner_schedule


def test_one_topic_per_day_with_overflow():
    entries = [{"catalogPath": p} for p in ["u", "m", "m", "m", "m", "m", "f"]]
    days = planner_schedule.schedule_by_topic(date(2030, 1, 1), entries, 4)
    assert [d[-2:] for d in days] == ["01", "02", "02", "02", "02", "03", "04"]


def test_parts_of_a_topic_slide_together_in_number_order():
    def part(n, day, status="todo"):
        return {"id": f"p{n}", "quiz_id": "m", "section": f"PART-{n}", "mock_kind": "topic",
                "catalog_path": "motion", "title": f"Motion PART-{n}", "scheduled_date": day, "status": status}

    done = part(1, "2030-01-01", "done")
    rows = [done, part(10, "2030-01-03"), part(9, "2030-01-03"), part(2, "2030-01-02")]
    moves = planner_schedule.plan_pull_forward(done, rows, {})
    assert [(m["id"], m["to"][-2:]) for m in moves] == [("p2", "01"), ("p9", "02")]
