"""Unit tests for Telegram Bot formatting, streak calculation, and webhook/cron security."""
from datetime import date

from app.routers.notifications import _verify_secret
from app.services import telegram_bot as tg


def test_compute_streak_from_items():
    items = [
        {"status": "done", "scheduled_date": "2026-12-21"},
        {"status": "done", "scheduled_date": "2026-12-20"},
        {"status": "done", "scheduled_date": "2026-12-19"},
        {"status": "todo", "scheduled_date": "2026-12-18"},
    ]
    assert tg.compute_streak_from_items(items, ref_day=date(2026, 12, 21)) == 3
    # Still counts yesterday if today isn't finished yet
    assert tg.compute_streak_from_items(items, ref_day=date(2026, 12, 22)) == 3
    # Broken after missing a full day
    assert tg.compute_streak_from_items(items, ref_day=date(2026, 12, 23)) == 0


def test_format_morning_digest_and_overdue_alert():
    tasks = [
        {"title": "CGL Mock #05", "status": "todo"},
        {"title": "Chemistry Lec 3", "status": "in_progress"},
        {"title": "Vocab 50 Words", "status": "todo"},
        {"title": "SpeedMath Drill", "status": "todo"},
    ]
    txt, markup = tg.format_morning_digest("Rahul", tasks, streak_days=12, planner_url="https://example.com/planner")
    assert "Good morning, Rahul!" in txt
    assert "CGL Mock #05 + Chemistry Lec 3 + Vocab 50 Words (+1 more)" in txt
    assert "12-day streak" in txt
    assert markup["inline_keyboard"][0][0]["url"] == "https://example.com/planner"

    otxt, omarkup = tg.format_overdue_alert("Rahul", tasks)
    assert "4 overdue tasks" in otxt
    assert "and 1 more" in otxt
    assert "Reschedule Now" in omarkup["inline_keyboard"][0][0]["text"]


def test_format_admin_upi_card_and_user_result():
    order = {
        "order_id": "ORD-123",
        "username": "rahul_ssc",
        "user_email": "rahul@example.com",
        "plan_name": "1 Year All Exams Pass",
        "final_amount": 99,
        "coupon_code": "SP2026",
        "utr": "412345678901",
    }
    card, markup = tg.format_admin_upi_card(order)
    assert "ORD-123" in card
    assert "SP2026" in card
    assert "412345678901" in card
    buttons = markup["inline_keyboard"][0]
    assert buttons[0]["callback_data"] == "upi:approve:ORD-123"
    assert buttons[1]["callback_data"] == "upi:reject:ORD-123"

    ok_txt, _ = tg.format_user_payment_result(order, approved=True, pass_exp="2027-12-21T00:00:00Z")
    assert "Pro Pass Activated" in ok_txt
    assert "2027-12-21" in ok_txt

    rej_txt, _ = tg.format_user_payment_result(order, approved=False, note="UTR mismatch")
    assert "Could Not Be Verified" in rej_txt
    assert "UTR mismatch" in rej_txt


def test_verify_secret_constant_time():
    assert _verify_secret("supersecret", "supersecret") is True
    assert _verify_secret("supersecret", "wrong") is False
    assert _verify_secret("supersecret", None) is False
