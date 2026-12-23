from uny.quickmath import handle_math


def test_arithmetic_with_words():
    assert handle_math("17*23 + 45 kitna hota hai") == "17*23 + 45 = 436"


def test_plus():
    assert handle_math("2+2") == "2+2 = 4"


def test_division():
    assert "= 25" in handle_math("kitna hota hai 100/4")


def test_power():
    assert "= 100" in handle_math("10^2")


def test_plain_text_none():
    assert handle_math("notes.txt padho") is None


def test_gibberish_none():
    assert handle_math("asdkjfh qwoiuer ??") is None


def test_date_range_not_math():
    assert handle_math("23-25 Dec chhutti") is None


def test_no_op_none():
    assert handle_math("kal subah 8 baje uthana") is None
