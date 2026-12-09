"""Convert the source kit's existing Quick Recruit draft into native 04 input."""

import argparse
import json
from pathlib import Path
from typing import TypedDict

import yaml


CHAPTERS = {
    "目标与范围": "goals_scope",
    "规则与异常": "rules_exceptions",
    "配置与数值": "configuration",
    "美术需求": "art",
    "服务器需求": "server",
    "客户端需求": "client",
    "验收标准": "acceptance",
}
CASE_ACTIONS = {
    "T01": ("步兵已解锁、脱战、16 粮、2/4 人口且成本 8", "点一次彩色招募"),
    "T02": ("满员且缺粮，以及有空位但缺粮两种情况", "分别点击灰按钮并直接请求"),
    "T03": ("QuickRecruit 已成功", "同一 requestId 重发，并核对客户端连续点击彩色按钮"),
    "T04": ("脱战主城底栏可见", "进入战斗并直接调用 QuickRecruit，再返回脱战"),
    "T05": (
        "可招募和受限两种状态，另有窄屏且名称过长情形",
        "按资源文件名回指并核对按钮",
    ),
    "T06": ("本次界面、功能清单和工单", "逐项比对"),
}


class RawRequirement(TypedDict):
    id: str
    text: str
    sources: list[str]
    teams: list[str]


class RawCase(TypedDict):
    id: str
    text: str
    sources: list[str]
    covers: list[str]


class EvidenceText(TypedDict):
    text: str
    source: str


class Requirement(RawRequirement):
    acceptance_ids: list[str]


class Case(TypedDict):
    id: str
    given: str
    when: str
    then: str
    evidence: str
    covers: list[str]


class CanonicalDraft(TypedDict):
    version: str
    sections: dict[str, EvidenceText]
    requirements: list[Requirement]
    acceptance: list[Case]


class SourceInput(TypedDict):
    brief: str
    existing_prd: CanonicalDraft


def source_input(fixture: Path, version: str) -> SourceInput:
    """Keep supplied wording and covers, resolving evidence to exact brief lines."""
    brief = (fixture / "brief.md").read_text(encoding="utf-8")
    draft = yaml.safe_load(
        (fixture / "records/prd-draft.yaml").read_text(encoding="utf-8")
    )
    evidence = yaml.safe_load(
        (fixture / "records/evidence.yaml").read_text(encoding="utf-8")
    )
    anchors = {}
    for key, row in evidence["evidence"].items():
        if row["file"] != "brief.md":
            raise ValueError(f"{key} does not reference this example's brief")
        quote = " ".join(row["quote"].split())
        matches = [
            f"brief.md#L{index}"
            for index, line in enumerate(brief.splitlines(), 1)
            if quote in " ".join(line.split())
        ]
        if len(matches) != 1:
            raise ValueError(f"{key} must reference exactly one brief line")
        anchors[key] = matches[0]

    source_sections = draft["sections"]
    raw_cases: list[RawCase] = source_sections["验收标准"]
    requirements: list[Requirement] = []
    acceptance: list[Case] = []
    sections: dict[str, EvidenceText] = {}
    for section, key in CHAPTERS.items():
        rows: list[RawRequirement] = source_sections[section]
        sections[key] = {
            "text": "\n".join(row["text"] for row in rows),
            "source": anchors[rows[0]["sources"][0]],
        }
        if key == "acceptance":
            continue
        for row in rows:
            requirement_id = row["id"]
            requirements.append(
                {
                    **row,
                    "sources": [anchors[source] for source in row["sources"]],
                    "acceptance_ids": [
                        case["id"]
                        for case in raw_cases
                        if requirement_id in case["covers"]
                    ],
                }
            )
    for row in raw_cases:
        given, when = CASE_ACTIONS[row["id"]]
        acceptance.append(
            {
                "id": row["id"],
                "given": given,
                "when": when,
                "then": row["text"],
                "evidence": anchors[row["sources"][0]],
                "covers": row["covers"],
            }
        )
    if {row["id"] for row in requirements} != {
        requirement for case in acceptance for requirement in case["covers"]
    }:
        raise ValueError("Source acceptance must cover each actual requirement")
    return {
        "brief": brief,
        "existing_prd": {
            "version": version,
            "sections": sections,
            "requirements": requirements,
            "acceptance": acceptance,
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture", type=Path)
    parser.add_argument("version")
    options = parser.parse_args()
    print(
        json.dumps(source_input(options.fixture, options.version), ensure_ascii=False)
    )


if __name__ == "__main__":
    main()
