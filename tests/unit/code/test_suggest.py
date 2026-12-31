"""Follow-up suggestions stay short and follow the length rules."""

from octop.code.suggest import acceptable


def test_acceptable_keeps_short_english_and_chinese() -> None:
    assert acceptable("run the tests") == "run the tests"
    assert acceptable("先跑测试") == "先跑测试"


def test_acceptable_rejects_empty_and_long_lines() -> None:
    assert acceptable("") is None
    assert acceptable("yes") is None
    assert (
        acceptable("one two three four five six seven eight nine ten eleven twelve thirteen")
        is None
    )
    assert (
        acceptable("这是一句明显超过三十个字的中文建议用来确认过滤会把它丢掉并且不再显示出来")
        is None
    )
