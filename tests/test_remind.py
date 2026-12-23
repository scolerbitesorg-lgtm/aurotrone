from datetime import datetime

from uny import remind

NOW = datetime(2026, 12, 23, 8, 47, tzinfo=remind.IST)


class FakeAgent:
    def __init__(self):
        self.calls = []

    def schedule_once(self, name, when, action, payload=None):
        self.calls.append((name, when, action, payload))
        return {"id": "abc123"}


def test_kal_subah_next_day_8am():
    when = remind.parse_when("kal subah 8 baje uthana, reminder laga do", NOW)
    assert when.day == 24 and when.hour == 8 and when.minute == 0


def test_after_minutes():
    when = remind.parse_when("20 min baad chai yaad dila dena", NOW)
    assert (when - NOW).total_seconds() == 20 * 60


def test_after_hours():
    when = remind.parse_when("2 ghante baad dawa reminder", NOW)
    assert (when - NOW).total_seconds() == 2 * 3600


def test_evening_word_means_pm():
    when = remind.parse_when("shaam 6 baje gym jana yaad dila", NOW)
    assert when.hour == 18


def test_past_time_rolls_to_tomorrow():
    when = remind.parse_when("7 baje subah uthana reminder", NOW)
    assert when.day == 24 and when.hour == 7


def test_no_time_asks_instead_of_claiming():
    reply = remind.handle_reminder("reminder laga do", FakeAgent(), 1, NOW)
    assert "time batao" in reply
    assert "set hai" not in reply


def test_real_reminder_is_scheduled():
    agent = FakeAgent()
    reply = remind.handle_reminder("kal subah 8 baje uthana, reminder laga do", agent, 99, NOW)
    assert len(agent.calls) == 1
    name, when, action, payload = agent.calls[0]
    assert action == "chat_job" and payload["chat"] == 99
    assert "24 Dec, 08:00 AM IST" in reply and "abc123" in reply


def test_plain_chat_is_not_hijacked():
    assert remind.handle_reminder("hello bhai kya haal", FakeAgent(), 1, NOW) is None
    assert remind.handle_reminder("2+2 kitna hota hai", FakeAgent(), 1, NOW) is None
