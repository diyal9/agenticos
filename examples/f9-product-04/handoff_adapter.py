"""Adapt the sealed product packet to the existing 05 brief."""

from textwrap import dedent

_ADAPTER = r"""
import re

TEAMS = {"art": "美术", "server": "服务端", "client": "客户端"}
CHAPTERS = {
    "goals_scope": "目标与范围",
    "rules_exceptions": "规则与异常",
    "configuration": "配置与数值",
    "art": "美术需求",
    "server": "服务器需求",
    "client": "客户端需求",
    "acceptance": "验收标准",
}

def require(condition, message):
    if not condition:
        raise ValueError(message)

def sha256(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value) is not None

def handoff(args):
    packet = args["packet"]
    rehearsal = args["allow_rehearsal"] is True
    expected_outcome = "rehearsal_completed" if rehearsal else "handoff_completed"
    require(
        packet.get("step") == "finish"
        and packet.get("stage_statuses", {}).get("4") == "completed"
        and packet.get("mode") == ("rehearsal" if rehearsal else "production")
        and packet.get("outcome") == expected_outcome
        and packet.get("production_ready") is (not rehearsal),
        "HANDOFF_NOT_READY: 04 尚未完成指定模式的交接",
    )
    project = args["expected_project_id"]
    producer = args["expected_producer"]
    recipients = args["expected_recipients"]
    require(packet.get("project_id") == project, "HANDOFF_PROJECT_MISMATCH: 项目不符")
    require(packet.get("producer_user_id") == producer, "HANDOFF_PRODUCER_MISMATCH: 制作人不符")
    require(
        set(recipients) == set(TEAMS)
        and len(set(recipients.values())) == len(TEAMS)
        and producer not in recipients.values()
        and packet.get("recipient_user_ids") == recipients,
        "HANDOFF_RECIPIENTS_MISMATCH: 须由三位不同收件人分别确认",
    )
    version = packet["version"]
    records = packet["records"]
    finish = records["finish"]["data"]
    prd_hash = finish["prd_sha256"]
    signature = records["signature"]
    approval = signature["approval"]
    prd = records["prd"]
    review = records["review"]
    require(
        isinstance(version, str) and bool(version.strip())
        and sha256(prd_hash)
        and prd["data"]["version"] == version
        and review["data"]["version"] == version
        and review["data"]["subject_sha256"] == prd_hash
        and review["artifact"]["sha256"] == prd_hash
        and signature["data"]["version"] == version
        and signature["data"]["subject_sha256"] == prd_hash
        and approval["actor_id"] == producer
        and bool(approval["decided_at"]),
        "HANDOFF_PRD_MISMATCH: 独立校审与制作人签版必须指向同一版 PRD",
    )
    require(
        prd["agent"]["agent_id"] != review["agent"]["agent_id"]
        and prd["agent"]["agent_run_id"] != review["agent"]["agent_run_id"],
        "HANDOFF_REVIEW_NOT_INDEPENDENT: 策划与校审应分别运行",
    )
    orders = packet["orders"]
    hashes = finish["order_file_sha256"]
    require(set(orders) == set(TEAMS) and set(hashes) == set(TEAMS),
            "HANDOFF_MISSING_ORDER: 三方工单及摘要未齐")
    for role in TEAMS:
        order = orders[role]
        recipient = recipients[role]
        receipt = records.get("receipt_" + role)
        require(isinstance(receipt, dict), "HANDOFF_RECEIPT_MISSING: " + role)
        data = receipt["data"]
        actor = receipt["approval"]
        require(
            data["version"] == version and order["version"] == version,
            "HANDOFF_RECEIPT_VERSION_MISMATCH: " + role,
        )
        require(
            order["role"] == role and order["project_id"] == project
            and order["round_id"] == packet["round_id"] and order["prd_sha256"] == prd_hash
            and order["recipient_user_id"] == recipient and actor["actor_id"] == recipient
            and bool(actor["decided_at"]) and sha256(hashes[role])
            and data["subject_sha256"] == hashes[role] == receipt["artifact"]["sha256"]
            and bool(order["requirements"]) and bool(order["acceptance"]),
            "HANDOFF_RECEIPT_MISMATCH: 工单、哈希或实际收件人不符 " + role,
        )

    lines = [
        f"项目 ID：{project}",
        f"04 已验收版本：{version}；交接轮次：{packet['round_id']}",
        f"签版 PRD SHA-256：{prd_hash}",
        f"制作人签版：{producer}；签认时间：{approval['decided_at']}",
        "本次为隔离流程演练。只验证 05 接收并整理实施范围，不授权游戏实施或正式放行。"
        if rehearsal else "三方已核对同版工单，可整理实施范围。候选尚待提交和复验。",
        "",
        "# 已签 PRD",
    ]
    for key, title in CHAPTERS.items():
        section = prd["data"]["sections"][key]
        lines.extend([f"## {title}", section["text"], f"出处：{section['source']}"])
    for role, name in TEAMS.items():
        order = orders[role]
        actor = records["receipt_" + role]["approval"]
        lines.extend([
            "",
            f"## {name}工单 · {version}",
            f"工单文件 SHA-256：{hashes[role]}",
            f"签收账号：{actor['actor_id']}；签收时间：{actor['decided_at']}",
            f"回执原文：{actor['note']}",
            "### 需求条款",
        ])
        for row in order["requirements"]:
            refs = "、".join(row["sources"])
            cases = "、".join(row["acceptance_ids"])
            lines.extend([f"- {row['id']} {row['text']}", f"  出处：{refs}；验收：{cases}"])
        lines.append("### 验收要求")
        for case in order["acceptance"]:
            lines.extend([
                f"- {case['id']}：给定 {case['given']}；当 {case['when']}；应 {case['then']}",
                f"  出处：{case['evidence']}",
            ])
    brief = "\n".join(lines)
    require(len(brief) <= 24000, "HANDOFF_BRIEF_TOO_LARGE: 交接材料超过 05 入参预算")
    return {"brief": brief}

handoff(args)
"""


def code() -> str:
    """Return the code for the pure Python workflow node."""
    return dedent(_ADAPTER).strip()
