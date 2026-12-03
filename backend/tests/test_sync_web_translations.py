"""Workbook suggestions are keyed edits, including after a failed deployment is retried."""

import importlib.util
from pathlib import Path

import pytest
from openpyxl import Workbook

_spec = importlib.util.spec_from_file_location(
    "sync_web_translations",
    Path(__file__).resolve().parents[2] / "scripts/sync_web_translations.py",
)
assert _spec and _spec.loader
sync = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sync)


@pytest.fixture
def book() -> Workbook:
    wb = Workbook()
    sheet = wb.active
    assert sheet is not None
    sheet.title = "全部中英对照"
    sheet.append(["title"])
    sheet.append(["instructions"])
    sheet.append(["英文原文", "当前简体中文", "界面模块", "翻译键", "记录状态", "建议译文"])
    sheet.append(["Jobs", "职位", "任务", "jobs.title", "已有译文", "任务"])
    for name in ("修订记录", "英文术语", "模块索引"):
        wb.create_sheet(name)["A3"] = "列名"
    return wb


def test_apply_and_retry(book: Workbook) -> None:
    source = {"jobs.title": "Jobs"}
    result = {"jobs.title": "任务"}
    assert sync.proposals(book, source, {"jobs.title": "职位"}) == result
    assert sync.proposals(book, source, result) == result
    sync.refresh(book, source, result, result)
    assert book["全部中英对照"]["B4"].value == "任务"
    assert book["全部中英对照"]["F4"].value is None
    assert book["修订记录"]["D4"].value == "职位"
    assert book["修订记录"]["B4"].value == "任务"
    assert sync.proposals(book, source, result) == {}


def test_reject_stale_or_formula(book: Workbook) -> None:
    with pytest.raises(ValueError, match="中文已"):
        sync.proposals(book, {"jobs.title": "Jobs"}, {"jobs.title": "作业"})
    with pytest.raises(ValueError, match="英文原文"):
        sync.proposals(book, {"jobs.title": "Scheduled jobs"}, {"jobs.title": "职位"})
    book["全部中英对照"]["F4"] = "=1+1"
    with pytest.raises(ValueError, match="公式"):
        sync.proposals(book, {"jobs.title": "Jobs"}, {"jobs.title": "职位"})
