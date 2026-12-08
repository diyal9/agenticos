"""Synchronize the Chinese review workbook with this computer's AgenticOS web preview."""

# ruff: noqa: RUF001, S603
# Messages use Chinese punctuation. Subprocesses run fixed local tools without workbook-supplied arguments.

import hashlib
import json
import os
import shutil
import subprocess
import sys
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from copy import copy
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

from openpyxl import load_workbook
from openpyxl.cell import Cell
from openpyxl.workbook import Workbook
from openpyxl.worksheet.hyperlink import Hyperlink
from openpyxl.worksheet.worksheet import Worksheet

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"
BOOK = ROOT / "docs/design/localization/AI工作台-Web中英文对照.xlsx"
CATALOG = FRONT / "messages/zh.json"
CATALOG_EN = FRONT / "messages/en.json"


def flatten(obj: dict, prefix: str = "") -> dict[str, str]:
    result = {}
    for name, value in obj.items():
        key = prefix + name
        if isinstance(value, dict):
            result.update(flatten(value, key + "."))
        else:
            result[key] = value
    return result


def assign(cell: Cell, value: str) -> None:
    cell.value = value
    cell.data_type = "s"


def keyed_rows(sheet: Worksheet, column: int) -> dict[str, int]:
    keys = {}
    for row in sheet.iter_rows(min_row=4):
        key = row[column - 1].value
        if not isinstance(key, str) or key in keys:
            raise ValueError(f"{sheet.title} 第 {row[0].row} 行翻译键缺失或重复")
        keys[key] = row[0].row
    return keys


def proposals(book: Workbook, english: dict[str, str], current: dict[str, str]) -> dict[str, str]:
    sheet = book["全部中英对照"]
    if [sheet.cell(3, i).value for i in (1, 2, 4, 6)] != [
        "英文原文",
        "当前简体中文",
        "翻译键",
        "建议译文",
    ]:
        raise ValueError("请保留全部中英对照的列名和顺序")
    result = {}
    for key, row in keyed_rows(sheet, 4).items():
        cell = sheet.cell(row, 6)
        if cell.value is None:
            continue
        if cell.data_type != "s" or not isinstance(cell.value, str) or not cell.value.strip():
            raise ValueError(f"{key}：建议译文须为文本，不能是公式、数字或空白")
        if key not in english or (sheet.cell(row, 1).value or "") != english[key]:
            raise ValueError(f"{key} 的英文原文已变更，请先核对原文")
        if current.get(key, english[key]) not in ((sheet.cell(row, 2).value or ""), cell.value):
            raise ValueError(f"{key} 的中文已在项目中变更，请核对后再同步")
        result[key] = cell.value
    return result


def append_styled(sheet: Worksheet, row: int, values: list) -> None:
    for i, value in enumerate(values, 1):
        cell = sheet.cell(row, i)
        cell._style = copy(sheet.cell(4, i)._style)
        if isinstance(value, str):
            assign(cell, value)
        else:
            cell.value = value


def refresh(
    book: Workbook, english: dict[str, str], chinese: dict[str, str], edits: dict[str, str]
) -> None:
    main, history, terms, index = (
        book[n] for n in ("全部中英对照", "修订记录", "英文术语", "模块索引")
    )
    rows = keyed_rows(main, 4)
    for row in sorted((rows[k] for k in rows.keys() - english.keys()), reverse=True):
        main.delete_rows(row)
    rows = keyed_rows(main, 4)
    history_rows = keyed_rows(history, 11)
    modules = keyed_rows(index, 2)
    counts, recent, same = Counter(), Counter(), Counter()
    first = {}
    changed = any(
        key not in rows or (main.cell(rows[key], 2).value or "") != value
        for key, value in chinese.items()
    )
    for key, value in chinese.items():
        ns = key.split(".")[0]
        if ns not in modules:
            modules[ns] = index.max_row + 1
            append_styled(index, modules[ns], [ns, ns, 0, 0, 0])
        module = index.cell(modules[ns], 1).value
        if key not in rows:
            rows[key] = main.max_row + 1
            append_styled(main, rows[key], [english[key], value, module, key, "新增", None])
        row = rows[key]
        old = main.cell(row, 2).value or ""
        status = main.cell(row, 5)
        if changed and status.value == "最近一轮修订":
            status.value = "此前修订"
        if old != value:
            status.value = "最近一轮修订"
            if key not in history_rows:
                history_rows[key] = history.max_row + 1
                append_styled(
                    history,
                    history_rows[key],
                    [
                        english[key],
                        value,
                        old,
                        old,
                        module,
                        "工作簿同步" if key in edits else "语言包更新",
                        "",
                        "",
                        "",
                        "",
                        key,
                    ],
                )
            assign(history.cell(history_rows[key], 4), old)
        assign(main.cell(row, 1), english[key])
        assign(main.cell(row, 2), value)
        if key in edits:
            main.cell(row, 6).value = None
        counts[ns] += 1
        same[ns] += english[key] == value
        recent[ns] += status.value == "最近一轮修订"
        first[ns] = min(first.get(ns, row), row)

    for sheet, keycol, currentcol, encol in ((history, 11, 2, 1), (terms, 9, 3, 8)):
        for key, row in keyed_rows(sheet, keycol).items():
            cell = sheet.cell(row, keycol)
            if key in rows:
                assign(sheet.cell(row, currentcol), chinese[key])
                assign(sheet.cell(row, encol), english[key])
                cell.hyperlink = Hyperlink(
                    ref=cell.coordinate, location=f"'全部中英对照'!A{rows[key]}"
                )
            else:
                cell.hyperlink = None
                assign(sheet.cell(row, currentcol), "（已移除）")
    for ns, row in modules.items():
        for col, val in enumerate((counts[ns], recent[ns], same[ns]), 3):
            index.cell(row, col).value = val
        cell = index.cell(row, 1)
        if ns in first:
            cell.hyperlink = Hyperlink(ref=cell.coordinate, location=f"'全部中英对照'!A{first[ns]}")
        else:
            cell.hyperlink = None
    for sheet in (main, history, terms, index):
        sheet.auto_filter.ref = f"A3:{sheet.cell(sheet.max_row, sheet.max_column).coordinate}"
    history["A1"] = f"修订记录 · {len(history_rows):,} 条"
    main["A2"] = (
        f"{datetime.now(UTC).astimezone().date()} · 在「建议译文」填入完整文本，保留参数与标签。保存并关闭 Excel，再双击同目录的「同步到 Web.cmd」。"
    )


def atomic_write(path: Path, data: bytes) -> None:
    with NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
    try:
        temp.write_bytes(data)
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


@contextmanager
def sync_lock() -> Iterator[None]:
    import msvcrt

    lock = Path(os.environ["TEMP"]) / (
        "agenticos-l10n-" + hashlib.sha256(str(BOOK).encode()).hexdigest()[:16]
    )
    with lock.open("a+b") as f:
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            raise ValueError("已有同步正在进行") from exc
        yield


def synchronize() -> None:
    preview = Path(os.environ["LOCALAPPDATA"]) / "AgenticOS/web-preview"
    if not (preview / "Dockerfile.web-zh").is_file():
        raise ValueError("此计算机没有配置本机 Web 预览环境")
    if BOOK.with_name("~$" + BOOK.name).exists():
        raise ValueError("请保存并关闭 Excel 后再同步")
    original_book = BOOK.read_bytes()
    original = CATALOG.read_bytes()
    book = load_workbook(BytesIO(original_book))
    english = {
        k: v
        for k, v in flatten(json.loads(CATALOG_EN.read_bytes())).items()
        if not k.startswith("legal.pl.")
    }
    tree = json.loads(original)
    edits = proposals(book, english, flatten(tree))
    for key, value in edits.items():
        target = tree
        parts = key.split(".")
        for part in parts[:-1]:
            target = target.setdefault(part, {})
        target[parts[-1]] = value
    candidate = (json.dumps(tree, indent=2, ensure_ascii=False) + "\n").encode()
    if b"\r\n" in original:
        candidate = candidate.replace(b"\n", b"\r\n")
    refresh(book, english, {**english, **flatten(tree)}, edits)
    output = BytesIO()
    book.save(output)
    book.close()
    docker = shutil.which("docker.exe")
    bun = shutil.which("bun.cmd") or shutil.which("bun.exe")
    if docker is None or bun is None:
        raise ValueError("请安装本机 Web 预览使用的 Docker 和 Bun")
    container = "agenticos-web-frontend-1"

    def inspect(field: str) -> str:
        return subprocess.check_output(
            [docker, "inspect", "-f", field, container], text=True
        ).strip()

    image = inspect("{{.Config.Image}}")
    if not image.startswith("agenticos-web-frontend:"):
        raise ValueError("运行中的服务不是本机 AgenticOS 前端镜像")
    previous = "agenticos-web-frontend:workbook-previous"
    label = "com.agenticos.zh-catalog-sha256"
    label_field = '{{ index .Config.Labels "' + label + '" }}'
    checksum = hashlib.sha256(candidate).hexdigest()
    compose_files = inspect(
        '{{ index .Config.Labels "com.docker.compose.project.config_files" }}'
    ).split(",")
    if not compose_files or any(not Path(path).is_file() for path in compose_files):
        raise ValueError("无法读取当前 Web 的部署配置，请先检查本机预览环境")
    compose = [
        docker,
        "compose",
        "-p",
        "agenticos-web",
        "--env-file",
        str(preview / "runtime.env"),
        *(argument for path in compose_files for argument in ("-f", path)),
        "up",
        "-d",
        "--no-build",
        "--no-deps",
        "--force-recreate",
        "--wait",
        "--wait-timeout",
        "90",
        "frontend",
    ]

    def verify_deployment() -> None:
        if inspect(label_field) != checksum or inspect("{{.State.Health.Status}}") != "healthy":
            raise ValueError("前端没有切换到已构建的健康镜像")

    if CATALOG.read_bytes() != original:
        raise ValueError("语言包在同步期间发生变化，请重试")
    if candidate != original:
        atomic_write(CATALOG, candidate)
    built = False
    try:
        subprocess.run(
            [
                bun,
                "run",
                "vitest",
                "run",
                "messages/catalog.test.ts",
                "-t",
                "Simplified Chinese preserves",
            ],
            cwd=FRONT,
            check=True,
        )
        if inspect(label_field) != checksum:
            subprocess.run([docker, "image", "tag", image, previous], check=True)
            subprocess.run(
                [
                    docker,
                    "build",
                    "--label",
                    f"{label}={checksum}",
                    "-t",
                    image,
                    "-f",
                    str(preview / "Dockerfile.web-zh"),
                    ".",
                ],
                cwd=FRONT,
                check=True,
            )
            built = True
            subprocess.run(compose, check=True)
        verify_deployment()
    except BaseException:
        if candidate != original and CATALOG.read_bytes() == candidate:
            atomic_write(CATALOG, original)
        if built:
            subprocess.run([docker, "image", "tag", previous, image], check=True)
            subprocess.run(compose, check=True)
        raise
    if (
        BOOK.read_bytes() != original_book
        or BOOK.with_name("~$" + BOOK.name).exists()
        or CATALOG.read_bytes() != candidate
    ):
        raise ValueError(
            "Web 已发布；工作簿或译文在同步期间又有改动，已保留，请关闭 Excel 后重新同步"
        )
    atomic_write(BOOK, output.getvalue())
    sys.stdout.write(f"Web 已更新，已处理 {len(edits)} 条建议并回写原工作簿。\n")


if __name__ == "__main__":
    try:
        with sync_lock():
            synchronize()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
