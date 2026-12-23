import re
from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))

_CUE = re.compile(r"(remind|yaad dila|utha|alarm|jaga)", re.I)
_AFTER = re.compile(r"(\d+)\s*(min|ghant|hour|hr|sec)", re.I)
_TIME = re.compile(r"(\d{1,2})(?:[:.](\d{2}))\s*(am|pm)?", re.I)
_BAJE = re.compile(r"(\d{1,2})\s*(?:baje|o'?clock|am|pm)", re.I)


def parse_when(t, now=None):
    now = now or datetime.now(IST)
    tl = t.lower()
    m = _AFTER.search(tl)
    if m:
        n = int(m.group(1))
        u = m.group(2)
        if u.startswith(("ghant", "hour", "hr")):
            return now + timedelta(hours=n)
        if u.startswith("sec"):
            return now + timedelta(seconds=n)
        return now + timedelta(minutes=n)
    cm = _TIME.search(tl) or _BAJE.search(tl)
    if not cm:
        return None
    g = cm.groups()
    hh = int(g[0])
    mm = int(g[1] or 0) if len(g) > 1 else 0
    mer = (g[2] or "").lower() if len(g) > 2 else ""
    if mer == "pm" or re.search(r"dopahar|shaam|sham|raat", tl):
        if hh < 12:
            hh += 12
    elif mer == "am" or re.search(r"subah|savere", tl):
        if hh == 12:
            hh = 0
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        return None
    when = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if re.search(r"\bkal\b", tl):
        when += timedelta(days=1)
    elif "parso" in tl:
        when += timedelta(days=2)
    elif when <= now:
        when += timedelta(days=1)
    return when


def _clean_task(t):
    x = re.sub(r"(?i)(reminder|remind|yaad dila\w*|alarm)\s*(laga\s*do|laga\s*dena|laga|set\s*kar\s*do|set|do)?", " ", t)
    x = re.sub(r"(?i)\b(kal|parso|subah|savere|dopahar|shaam|sham|raat|baje|am|pm|bajkar)\b", " ", x)
    x = re.sub(r"(?i)\b(min|mins|minute|minutes|ghanta|ghante|hour|hours|baad|after|baje)\b", " ", x)
    x = re.sub(r"\d{1,2}([:.]\d{2})?", " ", x)
    x = re.sub(r"\s+", " ", x).strip(" ,.-")
    return x or "reminder"


def handle_reminder(text, agent=None, chat_id=None, now=None):
    """Reminder/uthana wala message ho to asli reminder schedule karo, warna None."""
    t = (text or "").strip()
    if not t or len(t) > 300 or not _CUE.search(t):
        return None
    when = parse_when(t, now)
    if when is None:
        return ("Reminder ke liye time batao bhai - jaise '20 min baad' ya 'kal subah 8 baje'. "
                "Bina time ke main reminder set nahi kar sakti.")
    task = _clean_task(t)
    if agent is None:
        return None
    s = agent.schedule_once("remind:" + task[:30], when.timestamp(), "chat_job",
                            {"chat": chat_id, "task": task})
    return "Theek hai bhai, %s IST pe reminder set hai: %s (id %s)" % (
        when.strftime("%d %b, %I:%M %p"), task, (s or {}).get("id", "?"))
