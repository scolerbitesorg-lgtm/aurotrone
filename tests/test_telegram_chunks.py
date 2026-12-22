from uny.channels.telegram import TelegramChannel, _split_text


class FakeTg(TelegramChannel):
    def __init__(self):
        self.calls = []

    def _call(self, method, payload):
        self.calls.append((method, dict(payload)))
        return {"ok": True, "result": {"message_id": len(self.calls)}}


def test_short_text_single_message():
    tg = FakeTg()
    tg.send(1, "hello", reply_to=9)
    assert len(tg.calls) == 1
    assert tg.calls[0][1]["text"] == "hello"
    assert tg.calls[0][1]["reply_to_message_id"] == 9


def test_long_text_is_split_not_truncated():
    text = "\n".join("line %d: %s" % (i, "x" * 40) for i in range(300))
    assert len(text) > 8000
    tg = FakeTg()
    tg.send(1, text, reply_to=7)
    assert len(tg.calls) >= 3
    for _, payload in tg.calls:
        assert len(payload["text"]) <= 4000
    assert "reply_to_message_id" in tg.calls[0][1]
    assert all("reply_to_message_id" not in p for _, p in tg.calls[1:])
    joined = "".join(p["text"] for _, p in tg.calls)
    assert joined.split() == text.split()


def test_split_text_respects_limit():
    chunks = _split_text("a" * 9000, 4000)
    assert [len(c) for c in chunks] == [4000, 4000, 1000]


def test_split_text_empty():
    assert _split_text("", 4000) == []


def test_split_text_utf16_limit():
    from uny.channels.telegram import _split_text
    text = "\U0001F600" * 2500
    chunks = _split_text(text, 4000)
    assert len(chunks) >= 2
    assert all(len(c.encode("utf-16-le")) // 2 <= 4000 for c in chunks)
    assert "".join(chunks) == text
