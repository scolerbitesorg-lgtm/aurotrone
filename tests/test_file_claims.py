import os

from uny.speech import scrub_file_claims


def test_fake_path_scrubbed():
    reply = "File bana di bhai\nFile: /tmp/nahi_hai_xyz/uny_live.txt (16 bytes)\nContent: live test"
    out = scrub_file_claims(reply)
    assert "/tmp/nahi_hai_xyz" not in out
    assert "nahi bani" in out


def test_real_path_kept(tmp_path):
    f = tmp_path / "real.txt"
    f.write_text("alpha")
    reply = "File: %s\nalpha" % f
    assert scrub_file_claims(reply) == reply


def test_no_path_unchanged():
    reply = "Haan bhai, bolo kya karna hai"
    assert scrub_file_claims(reply) == reply


def test_empty_unchanged():
    assert scrub_file_claims("") == ""


def test_pytest_tmp_path_scrubbed():
    reply = "File: /tmp/pytest-of-arowaimodel/pytest-11/test_x0/uny_live.txt (16 bytes)"
    out = scrub_file_claims(reply)
    assert "pytest-of" not in out
