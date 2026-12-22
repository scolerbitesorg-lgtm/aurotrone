"""Reply hygiene: context-echo leak aur file task ka adhoora jawab (22 Dec live test ke bugs)."""

import os

from uny.llm import LLMClient
from uny.runner import build_agent, file_verify_block, make_handler, strip_echo


def test_chat_echo_suffix_hat_jata_h():
    reply = "2+2 = 4 (chat with 6351740460: 2+2 kitna hai)"
    assert strip_echo(reply, "2+2 kitna hai", 6351740460) == "2+2 = 4"


def test_placeholder_file_path_hat_jata_h():
    reply = "/tmp/x.txt bana raha hoon.. (this is the file path) /tmp/x.txt: hello"
    out = strip_echo(reply)
    assert "this is the file path" not in out
    assert "/tmp/x.txt: hello" in out


def test_saaf_reply_ko_chhua_nahi_jata():
    reply = "Rajasthan sabse bada state hai, area 3,42,239 km²."
    assert strip_echo(reply, "sabse bada state?", 1) == reply


def test_trailing_apna_message_echo_hatta_h():
    out = strip_echo("jawab 4 hai (2+2 kitna hai)", "2+2 kitna hai", 1)
    assert out == "jawab 4 hai"


def test_file_verify_block_asli_disk_se(tmp_path):
    p = tmp_path / "live.txt"
    p.write_text("live test 22 dec", encoding="utf-8")
    block = file_verify_block([str(p)])
    assert "✅ File:" in block
    assert str(p) in block
    assert f"{len('live test 22 dec')} bytes" in block
    assert "Content: live test 22 dec" in block


def test_file_verify_block_missing_file():
    block = file_verify_block(["/tmp/definitely-not-here-98765.txt"])
    assert "file check nahi hui" in block


def _llm_with(replies):
    seq = list(replies)

    def transport(url, payload):
        return {"choices": [{"message": {"content": seq.pop(0) if seq else "ok"}}]}

    return LLMClient(api_key="k", transport=transport)


def test_file_task_ka_jawab_verify_ke_saath_aata_h(tmp_path):
    agent = build_agent(str(tmp_path))
    target = tmp_path / "uny_live.txt"
    llm = _llm_with([
        f"UNY_WRITE: {target}\nlive test 22 dec",
        "File bana di bhai (this is the file path)",
    ])
    handler = make_handler(agent, llm)
    out = handler(6351740460, f"{target} banao jisme live test 22 dec likho, phir padh ke dikhao")
    assert os.path.exists(target), "file sach me banni chahiye"
    assert "✅ File:" in out, out
    assert "live test 22 dec" in out, out
    assert "this is the file path" not in out, out


def test_chat_echo_handler_se_bhi_nahi_nikalta(tmp_path):
    agent = build_agent(str(tmp_path))
    llm = _llm_with(["2+2 = 4 (chat with 6351740460: 2+2 kitna hai)"])
    handler = make_handler(agent, llm)
    out = handler(6351740460, "2+2 kitna hai")
    assert "chat with" not in out, out
    assert out.strip() == "2+2 = 4", out
