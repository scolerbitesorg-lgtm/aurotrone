from uny.runner import make_handler
from test_plugins import build_agent, _ReplyLLM


def _mk(tmp_path, monkeypatch):
    monkeypatch.setenv("UNY_PLUGINS", str(tmp_path / "plugs"))
    monkeypatch.delenv("UNY_OWNERS", raising=False)
    monkeypatch.setenv("UNY_STATE", str(tmp_path / "state"))
    return make_handler(build_agent(str(tmp_path)), _ReplyLLM("ho gaya"))


def test_start_and_help_get_fixed_reply(tmp_path, monkeypatch):
    h = _mk(tmp_path, monkeypatch)
    for text in ("/start", "/help", "/Start", "/help@uny_r34_test_bot"):
        out = h(55, text)
        assert "ho gaya" not in out
        assert "/help" in out


