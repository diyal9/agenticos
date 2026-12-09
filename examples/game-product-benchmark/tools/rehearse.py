"""Run and audit one synthetic rehearsal of the four privately installed benchmark stages."""

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlencode
from uuid import uuid4

from install_resources import Client

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from blueprints import NAMES
from compiler import identifier
from validators import CHAPTERS, FIVE, LOOP, TEAMS

GATES = {
    "01": {"intake_confirm": "intake"},
    "02": {"scope_confirm": "scope", "play_confirm": "play"},
    "03": {"materials": "material_vote", "feel": "feel_vote"},
    "04": {
        "signature_confirm": "signature",
        **{"receipt_" + t + "_confirm": "receipt_" + t for t in TEAMS},
    },
}
TERMINAL_ERRORS = {"failed", "cancelled", "budget_exceeded"}


def require(value: object, message: str) -> None:
    if not value:
        raise RuntimeError(message)


def compact(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def execute_document_case(before: dict, action: str) -> dict:
    """Evaluate the submitted RESTART document examples. This does not run a game."""
    require(action == "RESTART" and before["state"] in {"settled", "idle", "active"}, "Unspecified sample protocol")
    if before["state"] == "active":
        return dict(before)
    return {"state": "idle", "count": 0}


def fixture(owner: str, batch: str) -> dict:
    """Every source here is an explicitly synthetic excerpt embedded in this round's input."""
    project = "benchmark-rehearsal-" + batch
    version = "rehearsal-v1"
    source = "fixture://benchmark/" + batch + "#source"
    objective = "流程演练：记录一次菜单进入、结算及重开状态；只核对工作流交付。"

    def statement(text: str) -> dict:
        return {"text": text, "source": source}

    five = [
        "测试交接流程的完整性",
        "样本仅用文字说明界面状态，未委托美术素材",
        "进入、确认、结算与重开",
        "本轮只参考随附的状态清单，无外部游戏对照",
        "从进入页到结算页再重开",
    ]
    steps = dict(
        zip(
            LOOP,
            [
                statement(v)
                for v in (
                    "进入测试页",
                    "按一次确认",
                    "计数加一",
                    "显示结果",
                    "点击重开恢复初态",
                )
            ],
            strict=True,
        )
    )
    clause = (
        "演练协议 RESTART 接收 state 与 count：settled 时回到 idle 并将 count 归零（含已为零）；"
        "idle 收到重复请求保持零，active 收到提前请求保留原状态与计数。"
        "服务端清理计数，客户端显示状态，美术用「初始/进行/结算」区分三个状态标签。"
    )

    def state(name: str, count: int) -> dict:
        return {"state": name, "count": count}

    pairs = [
        ("AC-01", "正常", state("settled", 3), state("idle", 0)),
        ("AC-02", "边界", state("settled", 0), state("idle", 0)),
        ("AC-03", "重复", state("idle", 0), state("idle", 0)),
        ("AC-04", "拒绝提前重开", state("active", 2), state("active", 2)),
    ]
    traces = {}
    for key, label, before, expected in pairs:
        observed = execute_document_case(before, "RESTART")
        require(observed == expected, "Document protocol execution differs from the supplied case " + key)
        traces[key] = {
            "case": label,
            "before": before,
            "action": "RESTART",
            "expected": expected,
            "observed": observed,
            "matches_expected": observed == expected,
            "executed_by": "examples/game-product-benchmark/tools/rehearse.py#execute_document_case/v1",
        }
    criteria = [
        {
            "id": key,
            "given": compact(before),
            "when": "RESTART",
            "then": compact(after),
            "evidence": source.partition("#")[0] + "#" + key,
        }
        for key, _label, before, after in pairs
    ]
    intake = {
        "five": {k: dict(statement(v), quote=v) for k, v in zip(FIVE, five, strict=True)},
        "player": statement("流程演练操作者"),
        "hypothesis": statement("交接时可以追溯每项交付的版本与出处"),
        "pace": statement("每次演练只覆盖一次结算与重开"),
        "acceptance": [dict(c, source=source) for c in criteria],
    }
    scope = {
        "choices": [
            {
                "id": "D-01",
                "question": "是否纳入重开？",
                "blocking": True,
                "answer": "纳入，同一演练版本复核。",
                "source": source,
            }
        ],
        "loop": steps,
    }
    body = compact(
        {
            "kind": "non-playable rehearsal evidence",
            "round": batch,
            "version": version,
            "protocol": clause,
            "synthetic_cases": traces,
        }
    )
    manifest = {
        "project_id": project,
        "build_id": "rehearsal-" + batch,
        "entry_url": "https://rehearsal.invalid/fixture/" + batch,
        "befancy_conversation_url": "https://rehearsal.invalid/befancy-fixture/" + batch,
        "artifact_sha256": sha(body.encode()),
    }
    original = compact(manifest)
    manifest_hash = sha(original.encode())
    same = {
        "build_id": manifest["build_id"],
        "manifest_sha256": manifest_hash,
        "source": source,
    }
    play = {
        "submission": {
            "manifest": manifest,
            "manifest_sha256": manifest_hash,
            "qa": dict(
                same,
                steps=steps,
                case_results=[
                    {
                        "id": c["id"],
                        "observed": "文档协议演练解释器观察值（非游戏实机）：" + compact(traces[c["id"]]["observed"]),
                        "source": c["evidence"],
                        "verdict": "pass" if traces[c["id"]]["matches_expected"] else "fail",
                    }
                    for c in criteria
                ],
            ),
            "feedback": dict(same, text="演练样本记录覆盖结算与重开。"),
            "open_issues": [],
        },
        "artifact_download_url": "",
        "manifest_download_url": "",
        "rehearsal_artifact_text": body,
        "manifest_text": original,
    }
    chapters = [
        "仅按 document_and_contract_only 核对同轮文档与合同，验收依据是 RESTART 协议算例，不构成真实游戏试玩。",
        clause,
        "本协议只约定 RESTART、state、count；state 枚举 idle、active、settled。idle 的 count 为 0。",
        "美术交付的文字标签为 idle=初始、active=进行、settled=结算。",
        "服务端负责 RESTART 的状态更新：settled 时 count 归零并置 idle；idle 重复请求保持零；active 的提前请求保留原 state 与 count。",
        "客户端按服务端返回的 state 与 count 展示初始、进行或结算标签及计数，不自行改变计数。",
        "按 AC-01 至 AC-04 核对正常、零边界、重复、提前请求。",
    ]
    prd = {
        "version": version,
        "sections": {k: statement(v) for k, v in zip(CHAPTERS, chapters, strict=True)},
        "requirements": [
            {
                "id": "REQ-01",
                "text": clause,
                "sources": [source],
                "teams": list(TEAMS),
                "acceptance_ids": [c["id"] for c in criteria],
            }
        ],
        "acceptance": [dict(c, covers=["REQ-01"]) for c in criteria],
    }
    brief = {
        "description": objective,
        "review_scope": "document_and_contract_only",
        "source_registry": {
            source: {
                "version": version,
                "project_id": project,
                "source_kind": "发起人提供的合成委托原文",
                "requirement_id": "REQ-01",
                "quote": clause,
                "protocol": "RESTART",
                "labels": {"idle": "初始", "active": "进行", "settled": "结算"},
            },
            **{
                c["evidence"]: {
                    "sample_type": "文档协议解释器已执行的合成输入，非实机游戏",
                    "version": version,
                    **traces[c["id"]],
                }
                for c in criteria
            },
        },
        "source_note": source + " 为本轮发起人提供的封闭演练资料。URL 为占位，不存在真实可玩版本或真人反馈。",
        "provided_records": {
            "intake": intake,
            "scope": scope,
            "play": play,
            "pack": {
                "version": version,
                "structure": statement(five[-1]),
                "rationale": statement(objective),
            },
            "prd": prd,
            "review": {
                "kind": "独立审查用输入证据，不含校审结论",
                "version": version,
                "original_requirement": {"id": "REQ-01", "text": clause, "source": source},
                "test_protocol": "对照实际执行文档解释器的四行 before/action/observed/expected 记录和待签文件，自行复算、核对。仅评文档及协议，不主张真实游戏运行。",
                "acceptance_source_refs": [c["evidence"] for c in criteria],
                "fixture_file_sha256": manifest["artifact_sha256"],
                "fixture_bytes_text": body,
            },
            "handoff": {
                "current_task": "三项原生收件回执完成后，仅按真实演练记录核对签版、工单文件、收件账号、条款和AC-01至AC-04。",
                "handoff_recipients": dict.fromkeys(TEAMS, owner),
                "version": version,
                "delegation": "单一owner仅作流程演练。",
            },
        },
    }
    return {
        "project_id": project,
        "version": version,
        "round_id": batch,
        "mode": "rehearsal",
        "producer_user_id": owner,
        "recipient_user_ids": dict.fromkeys(TEAMS, owner),
        "brief": compact(brief),
        "supersedes_run_id": None,
    }


def pages(client: Client, path: str, **params: str) -> list[dict]:
    items = []
    while True:
        page = client.call("GET", path + "?" + urlencode(dict(params, skip=len(items), limit=100)))
        items.extend(page["items"])
        if len(items) >= page["total"]:
            return items
        require(page["items"], "Pagination ended before the recorded total")


def save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(path)


def validate_install(client: Client, org: str, builds: dict, resources: dict) -> tuple[str, dict]:
    require(
        org == builds["organization_id"] == resources["organization_id"],
        "Installation organization differs",
    )
    me = client.call("GET", "/auth/me")
    require(
        me["is_active"] and not me.get("impersonation"),
        "Need the active unimpersonated rehearsal owner",
    )
    owner = me["id"]
    require(
        any(row["id"] == org and row["role"] == "owner" for row in client.call("GET", "/orgs")["items"]),
        "Rehearsal requires this organization's owner",
    )
    ids = builds["workflows"]
    require(len({ids[k] for k in NAMES}) == 5, "Each benchmark phase needs its own workflow")
    versions = {}
    for key, name in NAMES.items():
        built = builds["builds"].get(key, {})
        require(
            built.get("installed") and built["check"]["graph_valid"],
            "Incomplete build for " + key,
        )
        detail = client.call("GET", "/workflows/" + ids[key])
        installed_name = name if key == "main" else name + " · 标杆候选 v2"
        require(
            detail["id"] == ids[key] and detail["name"] == installed_name and detail["owner_user_id"] == owner,
            "Wrong benchmark definition or owner for " + key,
        )
        if key == "main":
            require(
                detail["draft_revision"] == built["draft_revision"],
                "Parent draft changed since the build",
            )
        else:
            versions[key] = built["candidate_publication"]["id"]
            require(
                detail["current_version_id"] == versions[key],
                "Live stage changed since the build: " + key,
            )
    return owner, versions


def file_digest(client: Client, run: str, file: str) -> tuple[str, int]:
    # These are the caller's own small seed and documents. Stream the downloaded bytes to hash them independently.
    with client.session.get(
        client.base_url + f"/workflow-runs/{run}/files/{file}", stream=True, timeout=45
    ) as response:
        response.raise_for_status()
        digest = hashlib.sha256()
        size = 0
        for chunk in response.iter_content(65536):
            digest.update(chunk)
            size += len(chunk)
        return digest.hexdigest(), size


def check_gate(
    client: Client,
    wf: str,
    run: dict,
    nodes: dict,
    approval: dict,
    phase: str,
    data: dict,
    owner: str,
) -> tuple[str, str]:
    require(
        approval["workflow_run_id"] == run["id"] and approval["workflow_id"] == wf,
        "Approval belongs to another run",
    )
    require(
        approval["approver_user_ids"] == [owner] and not approval["approver_group_ids"],
        "Unexpected approval audience",
    )
    node = nodes.get(approval["node_run_id"])
    require(node is not None, "Approval node is absent from its live run")
    actions = {identifier(wf, k): v for k, v in GATES[phase].items()}
    action = actions.get(node["node_instance_id"])
    require(action is not None, "Unknown decision node in rehearsal")
    original = json.loads(approval["proposal"])
    if action in ("intake", "scope", "play"):
        provided = json.loads(data["brief"])["provided_records"][action]
        final = (
            provided
            if action == "play"
            else {
                "draft": provided,
                "blockers": [],
                "evidence_refs": [
                    provided["acceptance"][0]["source"] if action == "intake" else provided["choices"][0]["source"]
                ],
            }
        )
    else:
        final = original
        require(
            final["version"] == data["version"] and len(final.get("subject_sha256", "")) == 64,
            "Missing frozen subject in " + action,
        )
        by_instance = {n["node_instance_id"]: n for n in nodes.values()}
        if action in ("material_vote", "feel_vote"):
            pack = by_instance[identifier(wf, "pack")]["output"]["result"]
            require(
                final["subject_sha256"] == pack["hashes"]["pack"],
                "Incorrect pack vote target",
            )
        else:
            target = "prd_checksum" if action == "signature" else "order_checksum_" + action[8:]
            stored = by_instance[identifier(wf, target)]["output"]
            actual, size = file_digest(client, run["id"], stored["file_id"])
            require(
                actual == final["subject_sha256"] == stored["sha256"] and size == stored["byte_size"],
                "Downloaded document does not match this signature",
            )
    return action, compact(final)


def observe_wait(client: Client, root: str, child: str, phase: str, workflow: str, approval: dict) -> list[dict]:
    """Observe the same pending human decision and parked caller twice before approving."""
    snapshots = []
    for attempt in range(2):
        parent = client.call("GET", "/workflow-runs/" + root)
        calls = pages(client, f"/workflow-runs/{root}/nodes")
        target = identifier(workflow, "phase_" + phase)
        caller = next(row for row in calls if row["node_instance_id"] == target)
        asks = pages(client, "/workflow-approvals", workflow_run_id=child, status="pending")
        gate = pages(client, f"/workflow-runs/{child}/nodes", node_run_id=approval["node_run_id"])
        require(
            parent["status"] in ("running", "waiting")
            and caller["status"] == "waiting"
            and caller["waiting_reason"] == "external_event"
            and any(a["id"] == approval["id"] for a in asks)
            and len(gate) == 1
            and gate[0]["status"] == "waiting",
            "Expected the same pending gate and parked caller",
        )
        snapshots.append(
            {
                "root_id": root,
                "caller_step": caller["id"],
                "child_id": child,
                "approval_id": approval["id"],
                "root_status": parent["status"],
                "caller_waiting_reason": caller["waiting_reason"],
                "child_gate": gate[0]["id"],
                "child_waiting_reason": gate[0]["waiting_reason"],
                "observed_monotonic": time.monotonic(),
            }
        )
        if attempt == 0:
            time.sleep(4)
    return snapshots


def info(run: dict) -> dict:
    return {
        k: run.get(k)
        for k in (
            "id",
            "workflow_id",
            "workflow_version_id",
            "root_run_id",
            "causation_run_id",
            "mode",
            "status",
            "started_at",
            "ended_at",
            "error",
        )
    }


def audit(
    client: Client,
    phase_ids: dict,
    record: dict,
    result: dict,
    owner: str,
    resources: dict,
) -> None:
    out = result["output"]["structured"]
    p = out["packet"]
    require(
        p["mode"] == "rehearsal"
        and p["outcome"] == "rehearsal_completed"
        and p["production_ready"] is False
        and all(p["stage_statuses"].get(str(x)) == "completed" for x in range(1, 5)),
        "Final rehearsal contract failed",
    )
    require(
        p["round_id"] == record["round"] and p["producer_user_id"] == owner,
        "Final packet belongs to a different round",
    )
    by_action = {a["action"]: a for a in record["approvals"].values()}
    expected = {a for gates in GATES.values() for a in gates.values()}
    require(
        set(by_action) == expected and len(record["approvals"]) == len(expected),
        "Approval trail incomplete",
    )
    for action, approval in by_action.items():
        actual = p["records"][action]["approval"]
        require(
            actual["actor_id"] == owner
            and datetime.fromisoformat(actual["decided_at"]) == datetime.fromisoformat(approval["decided_at"])
            and actual["note"] == approval["note"],
            "Server-recorded human decision differs at " + action,
        )
    for action, role in (("prd", "prd-author"), ("review", "prd-reviewer")):
        agent = p["records"][action]["agent"]
        require(
            agent["agent_id"] == resources["agents"][role]["id"] and agent["agent_run_id"],
            "Wrong acting role for " + action,
        )
    record["agents"] = {k: p["records"][k]["agent"] for k in ("prd", "review")}
    files = {}
    for phase, run_id in phase_ids.items():
        require(
            run_id == out["stage_" + phase + "_run_id"],
            "Parent named a different stage run",
        )
        for file in client.call("GET", f"/workflow-runs/{run_id}/files")["items"]:
            actual, size = file_digest(client, run_id, file["id"])
            require(size == file["byte_size"], "Downloaded file length differs from catalog")
            files[run_id + "/" + file["id"]] = {
                "filename": file["filename"],
                "byte_size": size,
                "sha256": actual,
            }
    for phase, action, key in [
        ("02", "play", "artifact"),
        ("02", "play", "manifest_file"),
        ("04", "review", "artifact"),
    ] + [("04", "receipt_" + r, "artifact") for r in TEAMS]:
        item = p["records"][action][key]
        stored = files.get(phase_ids[phase] + "/" + item["file_id"])
        require(
            stored and stored["sha256"] == item["sha256"] and stored["byte_size"] == item["byte_size"],
            "Final record differs from downloaded " + action + " file",
        )
    signed_ids = [p["records"]["review"]["artifact"]["file_id"]] + [
        p["records"]["receipt_" + role]["artifact"]["file_id"] for role in TEAMS
    ]
    root_files = {f["file_id"] for f in result["output"]["artifacts"]}
    final_child = client.call("GET", "/workflow-runs/" + phase_ids["04"])
    child_files = {f["file_id"] for f in final_child["output"]["artifacts"]}
    require(
        len(set(signed_ids)) == 4 and set(signed_ids).issubset(root_files) and root_files == child_files,
        "The root must deliver the same reviewed PRD file and the three received work order files",
    )
    for file_id in signed_ids:
        actual, size = file_digest(client, result["id"], file_id)
        child_file = files[phase_ids["04"] + "/" + file_id]
        require(
            (actual, size) == (child_file["sha256"], child_file["byte_size"]),
            "Root download differs from the signed file",
        )
    record["signed_delivered_files"] = dict(zip(("prd", *TEAMS), signed_ids, strict=True))
    roles_by_stage = {
        "01": {"producer": "producer-partner"},
        "02": {"producer": "producer-partner"},
        "03": {"producer": "producer-partner"},
        "04": {"author": "prd-author", "reviewer": "prd-reviewer", "handoff": "handoff-coordinator"},
    }
    agent_runs = {}
    for phase, roles in roles_by_stage.items():
        items = pages(client, f"/workflow-runs/{phase_ids[phase]}/nodes")
        nodes = {n["node_instance_id"]: n for n in items}
        for key, role in roles.items():
            node = nodes[identifier(record["runs"][phase]["workflow_id"], key)]
            run_id = node["output"]["agent_run_id"]
            real = client.call("GET", "/runs/" + run_id)
            expected_role = resources["agents"][role]
            require(
                real["agent_id"] == expected_role["id"]
                and real["agent_version_id"] == expected_role["current_version_id"]
                and real["status"] == "completed",
                "Unexpected executing role version at " + phase + "/" + key,
            )
            agent_runs[phase + "/" + key] = {k: real[k] for k in ("id", "agent_id", "agent_version_id", "status")}
    record["role_runs"] = agent_runs
    record.update(
        files=files,
        outcome=p["outcome"],
        production_ready=p["production_ready"],
        stage_statuses=p["stage_statuses"],
        final_record_sha256=p["hashes"]["finish"],
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api", default="http://localhost:8000/api/v1")
    parser.add_argument("--organization", required=True)
    for key in ("workflows", "resources", "evidence"):
        parser.add_argument("--" + key, type=Path, required=True)
    parser.add_argument("--timeout", type=int, default=1800)
    options = parser.parse_args()
    builds = json.loads(options.workflows.read_text(encoding="utf-8-sig"))
    resources = json.loads(options.resources.read_text(encoding="utf-8-sig"))
    ids = builds["workflows"]
    client = Client(options.api, options.organization)
    owner, versions = validate_install(client, options.organization, builds, resources)
    path = options.evidence
    if path.exists():
        record = json.loads(path.read_text(encoding="utf-8"))
        require(
            record["workflow_id"] == ids["main"]
            and record["organization_id"] == options.organization
            and record["owner"] == owner
            and record["stage_versions"] == versions,
            "Receipt belongs to another installation",
        )
        require(
            record.get("root_run_id"),
            "Prior start has uncertain outcome; inspect the workbench before starting a new run",
        )
    else:
        record = {
            "organization_id": options.organization,
            "workflow_id": ids["main"],
            "owner": owner,
            "round": "uat-" + uuid4().hex[:12],
            "stage_versions": versions,
            "approvals": {},
            "runs": {},
        }
        save(path, record)
        started = client.call(
            "POST",
            "/workflow-runs",
            {
                "workflow_id": ids["main"],
                "mode": "test",
                "input": fixture(owner, record["round"]),
                "deadline_seconds": options.timeout,
            },
        )
        record["root_run_id"] = started["id"]
        save(path, record)
        print("Root rehearsal", started["id"], flush=True)
    root_id = record["root_run_id"]
    data = fixture(owner, record["round"])
    if record.get("outcome") == "rehearsal_completed":
        require((set(record["runs"]) - {"main"}) == set(GATES), "Saved phase history incomplete")
        result = client.call("GET", "/workflow-runs/" + root_id)
        require(
            result["status"] == "succeeded" and result["mode"] == "test" and result["workflow_id"] == ids["main"],
            "Invalid rehearsal receipt",
        )
        audit(client, {k: record["runs"][k]["id"] for k in GATES}, record, result, owner, resources)
        save(path, record)
        print("Verified completed rehearsal", root_id)
        return
    deadline = time.monotonic() + options.timeout
    root_input_verified = False
    while time.monotonic() < deadline:
        root = client.call("GET", "/workflow-runs/" + root_id)
        require(
            root["workflow_id"] == ids["main"] and root["root_run_id"] == root_id and root["mode"] == "test",
            "Cannot rehearse this root",
        )
        record["runs"]["main"] = info(root)
        phase_ids = {}
        for phase in GATES:
            prior = record["runs"].get(phase)
            if prior:
                child = client.call("GET", "/workflow-runs/" + prior["id"])
            else:
                rows = pages(
                    client,
                    "/workflow-runs",
                    workflow_id=ids[phase],
                    created_after=root["created_at"],
                )
                candidates = [r for r in rows if r["root_run_id"] == root_id and r["causation_run_id"] == root_id]
                require(len(candidates) <= 1, "Ambiguous child phase " + phase)
                if not candidates:
                    continue
                child = candidates[0]
            require(
                child["workflow_id"] == ids[phase]
                and child["root_run_id"] == root_id
                and child["causation_run_id"] == root_id
                and child["workflow_version_id"] == versions[phase],
                "Child history does not match the candidate",
            )
            run_id = child["id"]
            phase_ids[phase] = run_id
            record["runs"][phase] = info(child)
            if child["status"] in TERMINAL_ERRORS:
                save(path, record)
                raise RuntimeError(f"Stage {phase} {run_id} ended {child['status']}: {child['error']}")
            approvals = pages(client, "/workflow-approvals", workflow_run_id=run_id)
            new = [a for a in approvals if a["id"] not in record["approvals"]]
            if not new:
                continue
            nodes = {n["id"]: n for n in pages(client, f"/workflow-runs/{run_id}/nodes")}
            if not root_input_verified:
                trigger = identifier(ids["main"], "entry")
                entries = [
                    n
                    for n in pages(client, f"/workflow-runs/{root_id}/nodes")
                    if n["node_instance_id"] == trigger and n.get("output")
                ]
                require(
                    len(entries) == 1 and entries[0]["output"].get("payload") == data,
                    "Stored root input is not this exact synthetic rehearsal; no approvals submitted",
                )
                root_input_verified = True
            for approval in new:
                action, final = check_gate(client, ids[phase], child, nodes, approval, phase, data, owner)
                note = "仅作流程演练：" + action + " 核对本轮虚构样本和指定交接对象，未批准真实项目开工。"
                if approval["status"] == "pending":
                    if "waiting_before_decision" not in record:
                        record["waiting_before_decision"] = observe_wait(
                            client, root_id, run_id, phase, ids["main"], approval
                        )
                        save(path, record)
                    require(
                        approval["can_decide"] and approval["editable"],
                        "The owner cannot decide this approval",
                    )
                    approval = client.call(
                        "POST",
                        "/workflow-approvals/" + approval["id"],
                        {"approved": True, "note": note, "final": final},
                    )
                require(
                    approval["status"] == "approved"
                    and approval["decided_by_user_id"] == owner
                    and approval["note"] == note
                    and json.loads(approval["final"]) == json.loads(final)
                    and approval["decided_at"],
                    "Decision does not match this rehearsal",
                )
                record["approvals"][approval["id"]] = {
                    "action": action,
                    "run_id": run_id,
                    **{
                        k: approval[k]
                        for k in (
                            "node_run_id",
                            "decided_at",
                            "decided_by_user_id",
                            "note",
                            "edited",
                        )
                    },
                    "original_sha256": sha(approval["proposal"].encode()),
                    "final_sha256": sha(approval["final"].encode()),
                }
                save(path, record)
                print("Rehearsal approval", phase, action, approval["id"], flush=True)
        save(path, record)
        if root["status"] == "succeeded":
            require(
                len(phase_ids) == 4 and all(record["runs"][k]["status"] == "succeeded" for k in GATES),
                "Missing successful child phase",
            )
            audit(client, phase_ids, record, root, owner, resources)
            save(path, record)
            print(
                root_id,
                record["outcome"],
                "production_ready =",
                record["production_ready"],
                flush=True,
            )
            return
        require(
            root["status"] not in TERMINAL_ERRORS,
            f"Root {root_id} ended {root['status']}: {root.get('error')}",
        )
        time.sleep(3)
    raise TimeoutError("Rehearsal has not completed. Resume with the same evidence file: " + root_id)


if __name__ == "__main__":
    main()
