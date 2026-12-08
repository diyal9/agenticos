"""Native candidate-rework steps for the local game-workflow deployment."""

# Chinese handoff messages include a project ID delimiter parsed by Workbench.
# ruff: noqa: RUF001
import hashlib
import json
import os
from datetime import UTC, datetime, timedelta
from typing import Literal, cast
from uuid import NAMESPACE_URL, UUID, uuid5

import httpx
from pydantic import BaseModel, Field, ValidationError

from app.core.exceptions import AppException
from app.core.permissions import Perm
from app.core.secret_kinds import ApiKeySecret
from app.db.session import get_worker_db_context
from app.services.organization_secret import OrganizationSecretService
from app.services.project import ProjectService
from app.services.workflow_execution import context
from app.services.workflow_execution.errors import workflow_error
from app.workflows._registry import register
from app.workflows.contracts.definition import NodeDefinition, Port
from app.workflows.contracts.results import Completed, Failed, NodeResult, Waiting, WorkflowError


class ReturnInput(BaseModel):
    receipt: str
    decision: str
    reason: str | None = None
    implementation: str
    signed: str


class Plan(BaseModel):
    project_id: UUID
    candidate_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    expectations: dict[str, str] = Field(min_length=1, max_length=100)
    suite: str = ""
    browser_cases: list[dict] = Field(default_factory=list, max_length=100)


class Prepared(BaseModel):
    brief: str
    contract: Plan


class RetestInput(BaseModel):
    contract: Plan
    project_id: UUID
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    task: str = Field(pattern=r"^agenticos-[0-9a-f-]{36}$")
    url: str


class Result(BaseModel):
    ok: bool
    case_count: int
    sha256: str
    url: str
    task: str
    evidence_file: str
    report: str


def failed(message: str) -> Failed:
    return Failed(error=WorkflowError(code="CANDIDATE_REWORK", message=message))


def permitted() -> bool:
    run = context.current()
    return (
        not run.public_origin
        and run.auth.user_id is not None
        and str(run.organization_id) == os.environ.get("GAME_WB_ORG")
    )


async def prepare(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    if not permitted() or not isinstance(inp, ReturnInput) or inp.decision != "rejected":
        return failed("需要本运行的制作人退回决定。")
    run = context.current()
    try:
        plan = Plan.model_validate_json(inp.receipt.split("QA_EVIDENCE_JSON")[-1].strip())
        if not plan.suite and {
            "over_exact",
            "circle_edge_equal",
            "real_finish",
            "reset_runtime",
        }.issubset(plan.expectations):
            plan.suite = "rolling-hoop-v1.3"
        if plan.browser_cases and not plan.suite:
            plan.suite = "browser-dom-v1"
        if plan.suite not in ("rolling-hoop-v1.3", "browser-dom-v1"):
            return failed("本项目需要已登记的复测套件，或带 selector 和预期文本的 browser_cases。")
        async with get_worker_db_context() as db:
            svc = ProjectService(db)
            await svc.get(run.auth, plan.project_id, perm=Perm.PROJECTS_USE)
            src = await svc.file_bytes(
                run.auth, plan.project_id, path=f"prototype-{plan.candidate_sha256}.html"
            )
        if hashlib.sha256(src).hexdigest() != plan.candidate_sha256:
            return failed("项目中的基线文件与原回执不一致。")
        brief = (
            f"项目 ID：{plan.project_id}\n本次制作人退回游戏开发，工作流运行 {run.workflow_run_id}。在给定 HTML 基线上做限定修改，保留现有玩法、输入、签版行为及测试接口。新候选与原版本分别保存。\n"
            f"制作人原文：{inp.reason or '按本轮实施清单修订'}\n开发交付要求：{inp.implementation}\n签版材料：{inp.signed}\n"
            f"基线 SHA-256 {plan.candidate_sha256}；本轮复测套件 {plan.suite}。\n完整基线：\n{src.decode('utf8')}"
        )
        if len(brief) > 100000:
            return failed("工作台单文件交接超过当前 100000 字符限额。")
        return Completed(output=Prepared(brief=brief, contract=plan))
    except AppException as exc:
        return Failed(error=workflow_error(exc, retryable=False))
    except (ValidationError, UnicodeDecodeError) as exc:
        return failed("无效的项目回执或候选文本：" + type(exc).__name__)


async def retest(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    if not permitted() or not isinstance(inp, RetestInput):
        return failed("无法执行项目候选复测。")
    run = context.current()
    plan = inp.contract
    if inp.project_id != plan.project_id or inp.sha256 == plan.candidate_sha256:
        return failed("没有同项目的新指纹候选。")
    base = os.environ["GAME_WB_ENDPOINT"]
    slug = "agenticos-" + str(
        uuid5(
            NAMESPACE_URL, f"candidate-retest:{run.workflow_run_id}:{run.node_run_id}:{inp.sha256}"
        )
    )
    path = "api/tasks/" + slug
    spec = {
        "project_id": str(inp.project_id),
        "workflow_run_id": str(run.workflow_run_id),
        "node_run_id": str(run.node_run_id),
        "build_task": inp.task,
        "sha256": inp.sha256,
        "suite": plan.suite,
        "expectations": plan.expectations,
        "browser_cases": plan.browser_cases,
    }
    try:
        async with get_worker_db_context() as db:
            svc = ProjectService(db)
            await svc.get(run.auth, inp.project_id, perm=Perm.PROJECTS_USE)
            artifact = await svc.file_bytes(
                run.auth, inp.project_id, path=f"prototype-{inp.sha256}.html"
            )
            if hashlib.sha256(artifact).hexdigest() != inp.sha256:
                return failed("项目试玩文件指纹不符。")
            key = await OrganizationSecretService(db).open_for_address(
                run.auth, UUID(os.environ["GAME_WB_SECRET"]), base
            )
            if not isinstance(key, ApiKeySecret):
                return failed("无有效的工作台连接。")
        flow = "agenticos-candidate-retest"
        async with httpx.AsyncClient(
            base_url=base,
            headers={"Authorization": "Bearer " + key.api_key.get_secret_value()},
            timeout=20,
            trust_env=False,
        ) as cli:
            res = await cli.get(path)
            if res.status_code == 404:
                new = await cli.post(
                    "api/tasks",
                    data={"slug": slug, "workflow": flow, "intent": "同版浏览器复测 " + inp.sha256},
                    files={
                        "handoff": (
                            "qa-request.json",
                            json.dumps(spec).encode(),
                            "application/json",
                        )
                    },
                )
                if new.status_code != 409:
                    new.raise_for_status()
                res = await cli.get(path)
            job = res.raise_for_status().json()
            if job["task"]["workflow"] != flow:
                return failed("复测任务不匹配。")
            status = job["status"]["status"]
            j = job.get("job") or {}
            if not j and status == "idle":
                (await cli.post(path + "/run")).raise_for_status()
            if (
                status == "failed"
                or j.get("state") in {"failed", "cancelled"}
                or j.get("returncode") not in (0, None)
            ):
                return failed("Workbench 浏览器复测失败：" + slug)
            if status != "completed":
                return Waiting(
                    reason="timer",
                    resume_token=str(run.node_run_id),
                    resume_at=datetime.now(UTC) + timedelta(seconds=10),
                )

            async def read(name):
                return (
                    (await cli.get(path + "/artifacts/artifacts/" + name))
                    .raise_for_status()
                    .content
                )

            result = json.loads(await read("qa.json"))
            trace = await read("trace.json")
            if any(
                result.get(k) != v
                for k, v in {
                    "served_sha256": inp.sha256,
                    "artifact_sha256": inp.sha256,
                    "build_task": inp.task,
                    "qa_task": slug,
                    "project_id": str(inp.project_id),
                    "workflow_run_id": str(run.workflow_run_id),
                    "node_run_id": str(run.node_run_id),
                    "trace_sha256": hashlib.sha256(trace).hexdigest(),
                }.items()
            ):
                return failed("复测回执来源或轨迹指纹不符。")
            rows = result["cases"]
            obs = {r["id"]: r["actual"] for r in rows}
            ok = (
                bool(plan.expectations)
                and len(rows) == len(obs)
                and obs == plan.expectations
                and not result["errors"]
                and result["ok"] is True
            )
            prefix = f"retest-{slug}-{inp.sha256[:12]}"
            name = prefix + ".json"
            files = {prefix + "-frames.json": trace}
            for shot in result.get("screenshots", []):
                if shot not in {"finish.png", "drop.png"}:
                    return failed("复测附件未注册。")
                files[prefix + "-" + shot] = await read(shot)
            result.update(
                expectations=plan.expectations, verified=ok, entry=inp.url, attachments=list(files)
            )
            files[name] = json.dumps(result, ensure_ascii=False).encode()
        async with get_worker_db_context() as db:
            for filename, blob in files.items():
                await ProjectService(db).add_file(
                    run.auth, inp.project_id, path=filename, data=blob
                )
        wrong = [
            k for k in set(obs) | set(plan.expectations) if obs.get(k) != plan.expectations.get(k)
        ]
        url = "http://localhost:3000" + inp.url
        summary = f"[打开本版试玩]({url})\n\n候选 {inp.sha256}。本次运行的 Workbench 构建 {inp.task}，浏览器复测 {slug}。实测 {len(rows)} 项，差异 {wrong}，执行错误 {result['errors']}。完整结果在项目文件 {name}。真人指标待验证。"
        return Completed(
            output=Result(
                ok=ok,
                case_count=len(rows),
                sha256=inp.sha256,
                url=url,
                task=slug,
                evidence_file=name,
                report=summary,
            )
        )
    except AppException as exc:
        return Failed(error=workflow_error(exc, retryable=False))
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        return failed(f"复测任务 {slug} 读取失败：{type(exc).__name__}")


class EvidenceInput(BaseModel):
    receipt: str


class EvidenceOutput(BaseModel):
    dossier: str
    case_count: int
    section_count: int
    sha256: str


def observation_sections(receipt: dict, files: dict[str, bytes]) -> EvidenceOutput:
    plan = Plan.model_validate(receipt)
    sha = plan.candidate_sha256
    if receipt["served_sha256"] != sha or receipt["artifact_sha256"] != sha:
        raise ValueError("候选指纹不一致")
    traces = {}
    manifest = {}
    for item in receipt["files"]:
        path = item["path"]
        if path in manifest or hashlib.sha256(files[path]).hexdigest() != item["file_sha256"]:
            raise ValueError("原件清单重复或原件摘要不符")
        manifest[path] = item["file_sha256"]
    observations = []
    seen = set()
    for case in receipt["cases"]:
        key = case["id"]
        path, marker, fragment = case["evidence"].rpartition("#")
        if (
            not marker
            or fragment != key
            or path not in manifest
            or key in seen
            or case["sha256"] != sha
        ):
            raise ValueError("无效的观测引用")
        if path not in traces:
            source = json.loads(files[path])
            if (
                source["project_id"] != str(plan.project_id)
                or source["sha256"] != sha
                or source["served_sha256"] != sha
                or source["errors"] != []
            ):
                raise ValueError("原始记录与项目、候选或执行结果不符")
            indexed = {row["id"]: row for row in source["cases"]}
            if len(indexed) != len(source["cases"]):
                raise ValueError("原件用例编号重复")
            traces[path] = indexed
        row = traces[path][key]
        if row["actual"] != case["actual"] or not row["raw"]:
            raise ValueError("原件与回执不符或缺少原始观测")
        seen.add(key)
        observations.append(
            {
                "id": key,
                "expected": plan.expectations[key],
                "actual": row["actual"],
                "raw": row["raw"],
                "source": path + "#" + key,
            }
        )
    if seen != set(plan.expectations) or any(set(rows) - seen for rows in traces.values()):
        raise ValueError("原件、回执与验收清单覆盖不一致")
    sections = [observations[i : i + 6] for i in range(0, len(observations), 6)]
    dossier = json.dumps(
        {
            "project": str(plan.project_id),
            "role": receipt["role"],
            "sha256": sha,
            "entry": receipt["entry"],
            "verified_files": manifest,
            "blockers": receipt["blockers"],
            "sections": sections,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    if len(dossier) > 28500:
        raise ValueError("取证材料超过本节点上下文容量，请拆分验收批次")
    return EvidenceOutput(
        dossier=dossier, case_count=len(seen), section_count=len(sections), sha256=sha
    )


async def evidence(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    if not permitted() or not isinstance(inp, EvidenceInput):
        return failed("需要有项目使用权限的登录成员。")
    try:
        receipt = json.loads(inp.receipt.rsplit("QA_EVIDENCE_JSON", 1)[1])
        plan = Plan.model_validate(receipt)
        if not 1 <= len(receipt["files"]) <= 100:
            raise ValueError("无效的原件清单")  # noqa: TRY301 - handled by this node's refusal
        async with get_worker_db_context() as db:
            svc = ProjectService(db)
            auth = context.current().auth
            await svc.get(auth, plan.project_id, perm=Perm.PROJECTS_USE)
            files = {}
            for item in receipt["files"]:
                path = item["path"]
                files[path] = await svc.file_bytes(auth, plan.project_id, path=path)
        return Completed(output=observation_sections(receipt, files))
    except AppException as exc:
        return Failed(error=workflow_error(exc, retryable=False))
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        return failed("逐帧原件校验失败：" + type(exc).__name__)


for key, label, description, ins, outs, handler, effect in [
    (
        "workbench.receipt_evidence",
        "Verify receipt evidence",
        "Verify the original receipt files and extract observations by section.",
        EvidenceInput,
        EvidenceOutput,
        evidence,
        "read",
    ),
    (
        "workbench.rework_source",
        "Read the rework baseline",
        "Load the rejected candidate and its retest requirements for this project.",
        ReturnInput,
        Prepared,
        prepare,
        "read",
    ),
    (
        "workbench.candidate_retest",
        "Retest a candidate in Workbench",
        "Run browser checks against the new candidate fingerprint.",
        RetestInput,
        Result,
        retest,
        "write",
    ),
]:
    register(
        NodeDefinition(
            id=key,
            version=1,
            name=label,
            description=description,
            category="workbench",
            kind="action",
            config_schema=None,
            input_schema=ins,
            output_schema=outs,
            ports=(Port("in", "In", "input"), Port("out", "Out", "output", outs)),
            effect_kind=cast(Literal["read", "write"], effect),
            retry_guarantee="idempotent",
            handler=handler,
        )
    )
