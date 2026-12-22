from uny.speech import drop_unsolicited_identity as d


def test_drop():
    out = d("Haan! Main UNY hoon, Aarav ka personal AI agent. Kya madad chahiye?", "haan")
    assert "personal AI agent" not in out
    assert "Kya madad chahiye?" in out


def test_keep():
    t = "Main UNY hoon, Aarav ka personal AI agent."
    assert d(t, "tum kaun ho?") == t
