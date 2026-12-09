"""Regression cases for admission from 04 into 05."""

import ast

import pytest

from handoff_adapter import code

RECIPIENTS = {"art": "art-demo", "server": "server-demo", "client": "client-demo"}


def sample() -> dict:
    version = "demo-v1"
    prd_hash = "a" * 64
    order_hashes = {"art": "b" * 64, "server": "c" * 64, "client": "d" * 64}
    sections = {
        key: {"text": key + "正文", "source": "brief.md#1"}
        for key in (
            "goals_scope",
            "rules_exceptions",
            "configuration",
            "art",
            "server",
            "client",
            "acceptance",
        )
    }
    p = {
        "step": "finish",
        "stage_statuses": {"4": "completed"},
        "mode": "rehearsal",
        "outcome": "rehearsal_completed",
        "production_ready": False,
        "project_id": "quick-recruit-demo",
        "round_id": "demo-round",
        "version": version,
        "producer_user_id": "producer-demo",
        "recipient_user_ids": RECIPIENTS,
        "records": {
            "finish": {
                "data": {"prd_sha256": prd_hash, "order_file_sha256": order_hashes}
            },
            "prd": {
                "data": {"version": version, "sections": sections},
                "agent": {"agent_id": "writer", "agent_run_id": "writer-run"},
            },
            "review": {
                "data": {"version": version, "subject_sha256": prd_hash},
                "artifact": {"sha256": prd_hash},
                "agent": {"agent_id": "reviewer", "agent_run_id": "reviewer-run"},
            },
            "signature": {
                "data": {"version": version, "subject_sha256": prd_hash},
                "approval": {
                    "actor_id": "producer-demo",
                    "decided_at": "2026-12-09T00:00:00Z",
                },
            },
        },
        "orders": {},
    }
    for role, actor in RECIPIENTS.items():
        p["orders"][role] = {
            "role": role,
            "project_id": "quick-recruit-demo",
            "round_id": "demo-round",
            "version": version,
            "prd_sha256": prd_hash,
            "recipient_user_id": actor,
            "requirements": [
                {
                    "id": "REQ-01",
                    "text": "招募一名士兵",
                    "sources": ["brief.md#1"],
                    "acceptance_ids": ["AC-01"],
                }
            ],
            "acceptance": [
                {
                    "id": "AC-01",
                    "given": "16 粮",
                    "when": "发起招募",
                    "then": "剩 8 粮",
                    "evidence": "brief.md#2",
                }
            ],
        }
        p["records"]["receipt_" + role] = {
            "data": {"version": version, "subject_sha256": order_hashes[role]},
            "artifact": {"sha256": order_hashes[role]},
            "approval": {
                "actor_id": actor,
                "decided_at": "2026-12-09T00:00:01Z",
                "note": actor + "确认",
            },
        }
    return {
        "packet": p,
        "expected_project_id": "quick-recruit-demo",
        "expected_producer": "producer-demo",
        "expected_recipients": RECIPIENTS,
        "allow_rehearsal": True,
    }


def run(args: dict) -> dict:
    program = ast.parse(code())
    final_expression = program.body.pop()
    assert isinstance(final_expression, ast.Expr)
    namespace = {"args": args}
    exec(compile(program, "<handoff>", "exec"), namespace)
    return eval(
        compile(ast.Expression(final_expression.value), "<handoff>", "eval"), namespace
    )


def test_rehearsal_passes_the_signed_materials_without_formal_release() -> None:
    brief = run(sample())["brief"]
    assert brief.startswith("项目 ID：quick-recruit-demo")
    for text in (
        "目标与范围",
        "验收标准",
        "美术工单",
        "服务端工单",
        "客户端工单",
        "剩 8 粮",
    ):
        assert text in brief
    assert "只验证 05 接收" in brief
    assert "client-demo确认" in brief


@pytest.mark.parametrize(
    ("field", "value", "message"),
    [
        ("version", "demo-v0", "HANDOFF_RECEIPT_VERSION_MISMATCH"),
        ("subject_sha256", "a" * 64, "HANDOFF_RECEIPT_MISMATCH"),
    ],
)
def test_receipt_requires_the_same_version_and_file(
    field: str, value: str, message: str
) -> None:
    args = sample()
    args["packet"]["records"]["receipt_client"]["data"][field] = value
    with pytest.raises(ValueError, match=message):
        run(args)


def test_missing_receipt_cannot_dispatch() -> None:
    args = sample()
    del args["packet"]["records"]["receipt_client"]
    with pytest.raises(ValueError, match="HANDOFF_RECEIPT_MISSING"):
        run(args)


def test_receipt_must_be_from_its_own_approver() -> None:
    args = sample()
    args["packet"]["records"]["receipt_client"]["approval"]["actor_id"] = "art-demo"
    with pytest.raises(ValueError, match="HANDOFF_RECEIPT_MISMATCH"):
        run(args)


def test_rehearsal_cannot_pass_production_gate() -> None:
    args = sample()
    args["allow_rehearsal"] = False
    with pytest.raises(ValueError, match="HANDOFF_NOT_READY"):
        run(args)


def test_cross_project_output_cannot_dispatch() -> None:
    args = sample()
    args["expected_project_id"] = "different-project"
    with pytest.raises(ValueError, match="HANDOFF_PROJECT_MISMATCH"):
        run(args)
