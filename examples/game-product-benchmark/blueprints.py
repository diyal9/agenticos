"""Logical graphs compiled by the workbench, with no organization-specific resource IDs."""

import json
from pathlib import Path

from adapters import agent_schema

ROOT_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "project_id": {"type": "string", "minLength": 1, "title": "项目名称或代号"},
        "mode": {"type": "string", "enum": ["production", "rehearsal"], "title": "正式项目 / 验收演练"},
        "version": {"type": "string", "minLength": 1, "title": "本轮版本"},
        "round_id": {"type": "string", "minLength": 1, "title": "本轮编号"},
        "supersedes_run_id": {"type": ["string", "null"], "title": "被本轮替代的旧运行（首轮填 null）"},
        "producer_user_id": {"type": "string", "format": "uuid", "title": "制作人工作台账号 ID"},
        "recipient_user_ids": {
            "type": "object",
            "title": "三方接收人的工作台账号 ID",
            "additionalProperties": False,
            "properties": {role: {"type": "string", "format": "uuid"} for role in ("art", "server", "client")},
            "required": ["art", "server", "client"],
        },
        "brief": {"type": "string", "minLength": 1, "title": "制作人原话、参考及本轮输入材料"},
    },
    "required": [
        "project_id",
        "mode",
        "version",
        "round_id",
        "supersedes_run_id",
        "producer_user_id",
        "recipient_user_ids",
        "brief",
    ],
}
CALL_SCHEMA = {
    "type": "object",
    "properties": {"packet": {"type": "object"}},
    "required": ["packet"],
    "additionalProperties": False,
}
NAMES = {
    "01": "01 游戏立项 · 需求收口",
    "02": "02 游戏立项 · 原型与试玩",
    "03": "03 游戏立项 · 双票锁包",
    "04": "04 游戏立项 · PRD 与开工交接",
    "main": "游戏立项 · 全流程入口",
}


class Flow:
    def __init__(self, key: str) -> None:
        self.data = {"key": key, "name": NAMES[key], "entry": "entry", "nodes": [], "edges": [], "bindings": []}

    def node(self, key: str, definition: str, label: str, config: dict | None = None) -> str:
        self.data["nodes"].append({"key": key, "definition_id": definition, "label": label, "config": config or {}})
        return key

    def edge(self, source: str, target: str, port: str = "out") -> None:
        self.data["edges"].append([source, port, target])

    def bind(self, target: str, field: str, source: str, path: list | None = None, port: str = "out") -> None:
        self.data["bindings"].append(
            {"target": target, "field": field, "source": source, "path": path or [], "port": port}
        )

    def literal(self, target: str, field: str, value: object) -> None:
        self.data["bindings"].append({"target": target, "field": field, "literal": value})

    def script(self, key: str, label: str, code: str) -> str:
        return self.node(key, "code.python.simple", label, {"code": code})

    def adapter(self, key: str, operation: str, label: str) -> str:
        return self.node(key, "code.python.simple", label, {"code": {"$adapter": operation}})

    def validator(self, key: str, action: str, label: str, packet: str) -> str:
        result = self.node(key, "code.python.simple", label, {"code": {"$validator": action}})
        self.bind(result, "args/packet", packet, ["result"])
        return result

    def entry(self) -> str:
        entry = self.node("entry", "trigger.workflow_call", "接收已核准的前序交付", {"input_schema": CALL_SCHEMA})
        packet = self.script("packet", "读取本轮材料", "args['payload']['packet']")
        self.bind(packet, "args/payload", entry, ["payload"])
        self.edge(entry, packet)
        previous = {"01": None, "02": "01", "03": "02", "04": "03"}[self.data["key"]]
        verified = self.node(
            "verify_handoff",
            "workflow.verify_handoff",
            "向平台核对真实父运行与前序交付",
            {
                "caller_workflow_id": {"$workflow": "main"},
                "predecessor_workflow_id": {"$workflow": previous} if previous else None,
            },
        )
        self.bind(verified, "packet", packet, ["result"])
        self.edge(packet, verified)
        trusted = self.script("verified_packet", "使用平台核验后的前序材料", "args['handoff']['packet']")
        self.bind(trusted, "args/handoff", verified)
        self.edge(verified, trusted)
        return trusted

    def agent(self, key: str, action: str, role: str, packet: str, label: str, *, after: str | None = None) -> str:
        prompt = self.adapter(key + "_prompt", "agent:" + action, "整理任务与依据 · " + label)
        self.bind(prompt, "args/packet", packet, ["result"])
        if action == "review":
            self.literal(prompt, "args/reviewer", {"$agent": role})
        self.edge(after or packet, prompt)
        agent = self.node(
            key,
            "agent.run",
            label,
            {"agent": {"$agent": role}, "max_cost_usd": 0.25, "structured_output_schema": agent_schema(action)},
        )
        self.bind(agent, "prompt", prompt, ["result", "prompt"])
        self.edge(prompt, agent)
        return agent

    def approval(self, key: str, action: str, packet: str, previous: str, label: str, agent: str | None = None) -> str:
        prep = self.adapter(key + "_proposal", "human:" + action, "准备待核材料 · " + label)
        self.bind(prep, "args/packet", packet, ["result"])
        if agent:
            self.bind(prep, "args/agent", agent, ["structured"])
        self.edge(previous, prep)
        approval = self.node(
            key,
            "human.approval",
            label,
            {
                "title": label,
                "editable": True,
                "proposal_label": "本轮结构化材料（补齐后确认）",
                "proposal_format": "text",
            },
        )
        self.bind(approval, "proposal", prep, ["result", "proposal"])
        self.bind(approval, "details", prep, ["result", "details"])
        self.bind(approval, "approvers", prep, ["result", "approver_ids"])
        self.edge(prep, approval)
        returned = self.node(
            key + "_returned",
            "error.raise",
            "本轮退回 · " + label,
            {
                "code": "PRODUCT_RETURNED",
                "message": "本轮已退回，原话与制品保留。修订后引用本次运行号开启新轮次；不会进入下一阶段。",
            },
        )
        self.edge(approval, returned, "rejected")
        return approval

    def signed(self, key: str, action: str, packet: str, approval: str, label: str) -> str:
        validator = self.validator(key, action, label, packet)
        for field, source in [
            ("draft", "final"),
            ("decision", "decision"),
            ("actor_id", "decided_by_user_id"),
            ("decided_at", "decided_at"),
            ("note", "note"),
        ]:
            self.bind(validator, "args/" + field, approval, [source], "approved")
        self.edge(approval, validator, "approved")
        return validator

    def export(
        self, packet: str, documents: list[tuple[str, str]], *, final: bool = True, extra_files: list[str] | None = None
    ) -> str:
        prefix = "export" if final else "preview_" + packet
        label = (
            "整理封存文件"
            if final
            else {"orders": "整理三方工单", "review": "整理已校审 PRD 全文"}.get(packet, "整理立项送审材料")
        )
        export = self.adapter(prefix, "export", label)
        self.bind(export, "args/packet", packet, ["result"])
        self.edge(packet, export)
        previous = export
        files = []
        for index, (name, filename) in enumerate(documents):
            key = ("file_" if final else prefix + "_file_") + str(index)
            node = self.node(key, "convert.text_to_file", "生成文件 · " + filename, {"filename": filename})
            self.bind(node, "text", export, ["result", "documents", name])
            self.edge(previous, node)
            previous = node
            files.append(node)
        if not final:
            return previous
        collect = self.adapter("collect", "collect", "汇总本阶段文件")
        for index, node in enumerate(files + (extra_files or [])):
            self.bind(collect, "args/file" + str(index), node, ["file"])
        self.edge(previous, collect)
        output = self.node("output", "core.output", "交付同版结果及可下载制品")
        self.bind(output, "text", export, ["result", "message"])
        self.bind(output, "structured/packet", export, ["result", "packet"])
        self.bind(output, "artifacts", collect, ["result", "artifacts"])
        self.edge(collect, output)
        return output


def phase_one() -> dict:
    flow = Flow("01")
    packet = flow.entry()
    agent = flow.agent("producer", "intake", "producer-partner", packet, "制作人伙伴 · 整理五格与验证假设")
    approval = flow.approval("intake_confirm", "intake", packet, agent, "制作人核定需求与验收依据", agent)
    checked = flow.signed("intake", "intake", packet, approval, "核验真实制作人、五格和可观察判据")
    flow.export(checked, [("intake_md", "01-需求收口.md"), ("packet_json", "01-需求基线.json")])
    return flow.data


def phase_two() -> dict:
    flow = Flow("02")
    packet = flow.entry()
    agent = flow.agent("producer", "scope", "producer-partner", packet, "制作人伙伴 · 归并设计抉择")
    scope_gate = flow.approval("scope_confirm", "scope", packet, agent, "制作人确认本轮范围与阻断抉择", agent)
    scope = flow.signed("scope", "scope", packet, scope_gate, "核验已答抉择及本游戏完整闭环")
    play = flow.approval("play_confirm", "play", scope, scope, "登记 BeFancy 候选、同版试玩及下载入口")
    parse = flow.adapter("parse_play", "parse_play", "核对候选文件及来源声明")
    flow.bind(parse, "args/packet", scope, ["result"])
    flow.bind(parse, "args/record", play, ["final"], "approved")
    flow.edge(play, parse, "approved")
    branch = flow.node(
        "ingest_mode", "logic.if", "区分正式下载与明确标识的演练", {"condition": "value.mode == 'rehearsal'"}
    )
    flow.bind(branch, "value", parse, ["result"])
    flow.edge(parse, branch)
    fake_artifact = flow.node(
        "fixture_artifact",
        "convert.text_to_file",
        "演练文件 · 不包含可玩作品",
        {"filename": "rehearsal-not-a-game.txt"},
    )
    flow.bind(fake_artifact, "text", parse, ["result", "rehearsal_text"])
    flow.edge(branch, fake_artifact, "true")
    fake_manifest = flow.node(
        "fixture_manifest", "convert.text_to_file", "保存明确标识的演练清单", {"filename": "rehearsal-manifest.json"}
    )
    flow.bind(fake_manifest, "text", parse, ["result", "manifest_text"])
    flow.edge(fake_artifact, fake_manifest)
    download_artifact = flow.node(
        "download_artifact",
        "http.download",
        "下载 BeFancy 原始候选包",
        {"url": "https://example.invalid/candidate", "max_bytes": 25_000_000},
    )
    flow.bind(download_artifact, "url", parse, ["result", "artifact_download_url"])
    flow.edge(branch, download_artifact, "false")
    download_manifest = flow.node(
        "download_manifest",
        "http.download",
        "下载同次交付的原始清单",
        {"url": "https://example.invalid/manifest", "max_bytes": 1_000_000},
    )
    flow.bind(download_manifest, "url", parse, ["result", "manifest_download_url"])
    flow.edge(download_artifact, download_manifest)
    for key, artifact, manifest in [
        ("fixture_files", fake_artifact, fake_manifest),
        ("downloaded_files", download_artifact, download_manifest),
    ]:
        files = flow.adapter(key, "files", "归集候选文件 · " + ("演练" if key == "fixture_files" else "正式"))
        flow.bind(files, "args/artifact", artifact, ["file"])
        flow.bind(files, "args/manifest", manifest, ["file"])
        flow.edge(manifest, files)
    merge = flow.node("ingested", "logic.merge", "保留实际读取的那组候选文件", {"wait_for": "one"})
    flow.edge("fixture_files", merge)
    flow.edge("downloaded_files", merge)
    checksum = flow.node("checksum", "file.checksum", "计算候选包真实字节摘要")
    flow.bind(checksum, "file", merge, ["value", "result", "artifact"])
    flow.edge(merge, checksum)
    manifest_checksum = flow.node("manifest_checksum", "file.checksum", "保留原始清单的字节摘要（含 BOM）")
    flow.bind(manifest_checksum, "file", merge, ["value", "result", "manifest"])
    flow.edge(checksum, manifest_checksum)
    manifest = flow.node(
        "manifest", "file.read", "解析清单内容并保留原字节核验", {"parse_as": "text", "max_bytes": 1_000_000}
    )
    flow.bind(manifest, "file", merge, ["value", "result", "manifest"])
    flow.edge(manifest_checksum, manifest)
    checked = flow.validator("play", "play", "核验同版整局、真实包摘要及全部反馈", scope)
    flow.bind(checked, "args/draft", parse, ["result", "draft"])
    flow.bind(checked, "args/manifest_text", manifest, ["text"])
    for key in ("sha256", "byte_size", "file_id"):
        flow.bind(checked, "args/artifact_" + key, checksum, [key])
        flow.bind(checked, "args/manifest_" + key, manifest_checksum, [key])
    for field, path in [
        ("decision", "decision"),
        ("actor_id", "decided_by_user_id"),
        ("decided_at", "decided_at"),
        ("note", "note"),
    ]:
        flow.bind(checked, "args/" + field, play, [path], "approved")
    flow.edge(manifest, checked)
    flow.export(checked, [("playable_md", "02-同版候选与试玩.md"), ("packet_json", "02-试玩基线.json")])
    return flow.data


PACK_DOCUMENTS = [
    ("structure_md", "03-结构框图.md"),
    ("structure_summary_md", "03-结构框图摘要.md"),
    ("rationale_md", "03-立项逻辑.md"),
    ("rationale_summary_md", "03-立项逻辑摘要.md"),
    ("playable_md", "03-可玩指针.md"),
    ("playable_summary_md", "03-可玩指针摘要.md"),
    ("votes_md", "03-制作人双票.md"),
    ("votes_summary_md", "03-制作人双票摘要.md"),
    ("packet_json", "03-同版锁包.json"),
]


def phase_three() -> dict:
    flow = Flow("03")
    packet = flow.entry()
    agent = flow.agent("producer", "pack", "producer-partner", packet, "制作人伙伴 · 起草已玩范围立项材料")
    checked = flow.validator("pack", "pack", "冻结上游原件、候选与材料指纹", packet)
    flow.bind(checked, "args/draft", agent, ["structured"])
    flow.edge(agent, checked)
    preview = flow.export(
        checked,
        [
            ("structure_md", "送审-结构框图.md"),
            ("rationale_md", "送审-立项逻辑.md"),
            ("playable_md", "送审-候选与试玩.md"),
        ],
        final=False,
    )
    materials = flow.approval("materials", "material_vote", checked, preview, "制作人本人 · 材料是否覆盖已玩范围")
    materials_checked = flow.signed(
        "material_vote", "material_vote", checked, materials, "核验材料票真实身份与冻结指纹"
    )
    feel = flow.approval("feel", "feel_vote", materials_checked, materials_checked, "制作人本人 · 本版手感是否认可")
    sealed = flow.signed("feel_vote", "feel_vote", materials_checked, feel, "核验独立手感票并锁定同版八件套")
    flow.export(sealed, PACK_DOCUMENTS)
    return flow.data


def phase_four() -> dict:
    flow = Flow("04")
    packet = flow.entry()
    alternate = flow.node(
        "existing_prd", "trigger.manual", "已有策划案或 PRD · 单独委托入口", {"input_schema": ROOT_SCHEMA}
    )
    alt_packet = flow.script("alt_packet", "读取单独委托范围与未验证事项", "args['payload']")
    flow.bind(alt_packet, "args/payload", alternate, ["payload"])
    flow.edge(alternate, alt_packet)
    alt_gate = flow.approval("alt_confirm", "prd_entry", alt_packet, alt_packet, "制作人确认 PRD 委托 · 不补签前三阶段")
    alt_checked = flow.signed("prd_entry", "prd_entry", alt_packet, alt_gate, "核验独立委托与未核实事项")
    merge = flow.node("source", "logic.merge", "区分已锁立项包与单独 PRD 委托", {"wait_for": "one"})
    flow.edge(packet, merge)
    flow.edge(alt_checked, merge)
    source = flow.script("source_packet", "保留本次实际使用的入口状态", "args['source']['value']['result']")
    flow.bind(source, "args/source", merge)
    flow.edge(merge, source)
    author = flow.agent("author", "prd", "prd-author", source, "PRD 策划 · 七章成文与逐条来源")
    prd = flow.validator("prd", "prd", "核验七章、来源和可执行验收的双向覆盖", source)
    flow.bind(prd, "args/draft", author, ["structured"])
    flow.bind(prd, "args/agent_run_id", author, ["agent_run_id"])
    flow.literal(prd, "args/agent_id", {"$agent_id": "prd-author"})
    flow.edge(author, prd)
    preview_file = flow.export(prd, [("prd_md", "待签-PRD全文.md")], final=False)
    preview_checksum = flow.node("prd_checksum", "file.checksum", "冻结校审与签版所见文件的实际摘要")
    flow.bind(preview_checksum, "file", preview_file, ["file"])
    flow.edge(preview_file, preview_checksum)
    preview_text = flow.node(
        "prd_text", "file.read", "读取校审对象的实际文件正文", {"parse_as": "text", "max_bytes": 1_000_000}
    )
    flow.bind(preview_text, "file", preview_file, ["file"])
    flow.edge(preview_checksum, preview_text)
    reviewer = flow.agent(
        "reviewer", "review", "prd-reviewer", prd, "独立校审 · 对实际文件逐条核对", after=preview_text
    )
    flow.bind("reviewer_prompt", "args/document_checksum", preview_checksum)
    flow.bind("reviewer_prompt", "args/preview_text", preview_text, ["text"])
    reviewed = flow.validator("review", "review", "核验不同作者、实际校审运行及完整覆盖", prd)
    flow.bind(reviewed, "args/draft", reviewer, ["structured"])
    flow.bind(reviewed, "args/agent_run_id", reviewer, ["agent_run_id"])
    flow.literal(reviewed, "args/agent_id", {"$agent_id": "prd-reviewer"})
    for key in ("sha256", "file_id", "byte_size"):
        flow.bind(reviewed, "args/document_" + key, preview_checksum, [key])
    flow.edge(reviewer, reviewed)
    signature = flow.approval(
        "signature_confirm", "signature", reviewed, reviewed, "制作人本人核对同一个完整文件并签版"
    )
    signed = flow.signed("signature", "signature", reviewed, signature, "核验实际制作人对同稿同版的签版")
    orders = flow.validator("orders", "orders", "按签版原文生成三方工单及各自指纹", signed)
    flow.edge(signed, orders)
    previous = flow.export(
        orders,
        [("art_md", "送达-美术工单.md"), ("server_md", "送达-服务端工单.md"), ("client_md", "送达-客户端工单.md")],
        final=False,
    )
    order_files = ["preview_orders_file_" + str(index) for index in range(3)]
    order_checksums = {}
    for role, file in zip(("art", "server", "client"), order_files, strict=True):
        checksum = flow.node("order_checksum_" + role, "file.checksum", "冻结实际收件文件摘要 · " + role)
        flow.bind(checksum, "file", file, ["file"])
        flow.edge(previous, checksum)
        order_checksums[role] = checksum
        previous = checksum
    packet = orders
    for role, label in [("art", "美术"), ("server", "服务端"), ("client", "客户端")]:
        gate = flow.approval(
            "receipt_" + role + "_confirm",
            "receipt_" + role,
            packet,
            previous,
            label + "接收人本人 · 独立核对工单并回执",
        )
        flow.bind(gate + "_proposal", "args/document_checksum", order_checksums[role])
        packet = flow.signed(
            "receipt_" + role, "receipt_" + role, packet, gate, "核验" + label + "本人、版本与工单摘要"
        )
        for key in ("sha256", "file_id", "byte_size"):
            flow.bind(packet, "args/document_" + key, order_checksums[role], [key])
        previous = packet
    coordinator = flow.agent(
        "handoff", "handoff", "handoff-coordinator", packet, "开工交接 · 审计签版、三份文件和真实回执"
    )
    flow.bind("handoff_prompt", "args/document_checksum", preview_checksum)
    flow.bind("handoff_prompt", "args/preview_text", preview_text, ["text"])
    audit = flow.adapter("handoff_checked", "verify_handoff_audit", "逐方验证审计的角色、版本、文件、签收人与结论")
    flow.bind(audit, "args/packet", packet, ["result"])
    flow.bind(audit, "args/agent", coordinator, ["structured"])
    flow.bind(audit, "args/agent_run_id", coordinator, ["agent_run_id"])
    flow.literal(audit, "args/agent_id", {"$agent_id": "handoff-coordinator"})
    flow.edge(coordinator, audit)
    audit_file = flow.node("handoff_file", "convert.text_to_file", "留存独立交接审计", {"filename": "04-交接审计.json"})
    flow.bind(audit_file, "text", audit, ["result", "audit_json"])
    flow.edge(audit, audit_file)
    finished = flow.validator("finish", "finish", "三方齐备及审计通过才结束；演练永不标记正式放行", packet)
    flow.edge(audit_file, finished)
    flow.export(
        finished,
        [("receipts_md", "04-签认与三方回执.md"), ("packet_json", "04-交付档案.json")],
        extra_files=[preview_file, *order_files, audit_file],
    )
    return flow.data


def parent() -> dict:
    flow = Flow("main")
    entry = flow.node("entry", "trigger.manual", "游戏立项与开工准备 · 发起本轮", {"input_schema": ROOT_SCHEMA})
    previous = entry
    for phase in ("01", "02", "03", "04"):
        child = flow.node(
            "phase_" + phase, "workflow.run", NAMES[phase], {"workflow_id": {"$workflow": phase}, "wait": True}
        )
        path = ["payload"] if phase == "01" else ["output", "structured", "packet"]
        flow.bind(child, "input/packet", previous, path)
        flow.edge(previous, child)
        previous = child
    output = flow.node("output", "core.output", "查看本轮交付、文件及四次运行")
    flow.bind(output, "text", previous, ["output", "text"])
    flow.bind(output, "structured/packet", previous, ["output", "structured", "packet"])
    flow.bind(output, "artifacts", previous, ["output", "artifacts"])
    for phase in ("01", "02", "03", "04"):
        flow.bind(output, "structured/stage_" + phase + "_run_id", "phase_" + phase, ["run_id"])
    flow.edge(previous, output)
    return flow.data


def blueprints() -> list[dict]:
    root = Path(__file__).parent
    validator_source = (root / "validators.py").read_text(encoding="utf-8").split("# Host-only API", 1)[0]
    adapter_source = (root / "adapters.py").read_text(encoding="utf-8").split("# Host-only API", 1)[0]
    results = [phase_one(), phase_two(), phase_three(), phase_four(), parent()]
    for blueprint in results:
        blueprint.update(validator_source=validator_source, adapter_source=adapter_source)
    return results


if __name__ == "__main__":
    print(
        json.dumps(
            [{k: v for k, v in flow.items() if not k.endswith("_source")} for flow in blueprints()],
            ensure_ascii=False,
            indent=2,
        )
    )
