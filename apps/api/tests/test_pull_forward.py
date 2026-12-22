from app.services import planner_schedule


def _lecture(i, day, status="todo"):
    return {"id": f"i{i}", "quiz_id": f"yt:abc:v{i}", "scheduled_date": day, "status": status}


def test_later_lectures_take_the_previous_slot():
    done = _lecture(5, "2030-01-26", "done")
    rows = [done, _lecture(4, "2030-01-25"), _lecture(7, "2030-01-28"), _lecture(6, "2030-01-27"),
            {"id": "x", "quiz_id": "custom:1", "scheduled_date": "2030-01-27"}]
    moves = planner_schedule.plan_pull_forward(done, rows, {})
    assert [(m["id"], m["to"]) for m in moves] == [("i6", "2030-01-26"), ("i7", "2030-01-27")]


def test_own_tasks_never_slide():
    task = {"id": "x", "quiz_id": "custom:1", "scheduled_date": "2030-01-27"}
    assert planner_schedule.plan_pull_forward(task, [task], {}) == []
