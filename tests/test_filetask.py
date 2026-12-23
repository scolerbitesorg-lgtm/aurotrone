import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from uny.filetask import handle_file_task


def test_create_writes_real_file():
    reply = handle_file_task("ztest39.txt banao jisme teen lines likho: alpha, beta, gamma")
    assert "File ban gayi" in reply
    path = "/tmp/uny_files/ztest39.txt"
    assert os.path.isfile(path)
    assert open(path, encoding="utf-8").read() == "alpha\nbeta\ngamma\n"


def test_read_returns_content():
    handle_file_task("ztest39.txt banao jisme likho: hello, duniya")
    reply = handle_file_task("ztest39.txt padho aur batao kya likha hai")
    assert "hello" in reply and "duniya" in reply


def test_read_missing_file_is_honest():
    reply = handle_file_task("nope39.txt padho")
    assert "nahi mili" in reply


def test_unrelated_text_ignored():
    assert handle_file_task("kal mausam kaisa rahega") is None

def test_create_ek_file_banao():
    from uny import filetask
    out = filetask.handle_file_task("ek file banao abc1.txt jisme likho: x, y")
    assert out and "abc1.txt" in out and "x" in out

def test_long_create_still_handled():
    from uny import filetask
    out = filetask.handle_file_task("ek file banao long1.txt jisme likho: " + "x" * 500)
    assert out and "long1.txt" in out

def test_path_traversal_refused():
    from uny import filetask
    out = filetask.handle_file_task("ek file banao ../../etc/hosts jisme x likho")
    assert out and "allowed nahi" in out
