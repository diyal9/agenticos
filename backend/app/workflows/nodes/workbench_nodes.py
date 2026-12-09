"""Local Workbench bindings used by the published game development workflows."""

# Chinese user-facing messages and the project ID handoff delimiter are intentional.
# ruff: noqa: RUF001
import hashlib
import os
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode
from uuid import NAMESPACE_URL, UUID, uuid5

import httpx
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.core.permissions import Perm
from app.core.secret_kinds import ApiKeySecret
from app.db.session import get_worker_db_context
from app.schemas.project import ProjectCreate
from app.services.organization_secret import OrganizationSecretService
from app.services.project import ProjectService
from app.services.workflow_execution import context
from app.services.workflow_execution.errors import workflow_error
from app.workflows import files
from app.workflows._registry import register
from app.workflows.contracts.definition import NodeDefinition, Port
from app.workflows.contracts.io import FileRef
from app.workflows.contracts.results import Completed, Failed, NodeResult, Waiting, WorkflowError


class ProjectInput(BaseModel):
    project: str = Field(min_length=1, max_length=120)


class ProjectOutput(BaseModel):
    project_id: UUID
    name: str


class TaskInput(BaseModel):
    brief: str = Field(min_length=1, max_length=100000)


class Playable(BaseModel):
    task: str
    sha256: str
    url: str
    project_id: UUID


class PlayableWithFile(Playable):
    """The verified candidate and a run-scoped copy for downstream checks."""

    file: FileRef


class Receipt(BaseModel):
    task: str
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")


def failure(message: str) -> Failed:
    return Failed(error=WorkflowError(code="WORKBENCH_PROTOTYPE", message=message))


def admitted() -> bool:
    current = context.current()
    return (
        not current.public_origin
        and current.auth.user_id is not None
        and str(current.organization_id) == os.environ.get("GAME_WB_ORG")
    )


async def project(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    if not admitted() or not isinstance(inp, ProjectInput) or not inp.project.strip():
        return failure("需要有项目权限的已登录成员和项目名称或 ID。")
    name = inp.project.strip()
    current = context.current()
    auth = current.auth
    try:
        async with get_worker_db_context() as db:
            svc = ProjectService(db)
            if current.project_id is not None:
                row = await svc.get(auth, current.project_id, perm=Perm.PROJECTS_USE)
                try:
                    matches_bound = UUID(name) == row.id
                except ValueError:
                    matches_bound = name.casefold() == row.name.casefold()
                if not matches_bound:
                    return failure("输入的项目与当前工作流运行关联的项目不一致。")
                return Completed(output=ProjectOutput(project_id=row.id, name=row.name))
            try:
                project_id = UUID(name)
            except ValueError:
                key = f"game-project:{auth.organization_id}:{name.casefold()}"
                await db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0))))
                matches = []
                skip = 0
                while True:
                    page = await svc.list_projects(auth, search=name, skip=skip, limit=100)
                    matches.extend(p.id for p in page.items if p.name.casefold() == name.casefold())
                    skip += len(page.items)
                    if not page.items or skip >= page.total:
                        break
                if len(matches) > 1:
                    return failure("存在同名项目，请使用项目 ID。")
                if matches:
                    project_id = matches[0]
                elif auth.has(Perm.PROJECTS_EDIT):
                    project_id = (await svc.create(auth, ProjectCreate(name=name))).id
                else:
                    return failure("没有可关联的同名项目，你的账号也没有创建项目权限。")
            row = await svc.get(auth, project_id, perm=Perm.PROJECTS_USE)
            return Completed(output=ProjectOutput(project_id=row.id, name=row.name))
    except AppException as exc:
        return Failed(error=workflow_error(exc, retryable=False))


async def prototype(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    return await _prototype(inp, with_file=False)


async def prototype_with_file(config: BaseModel | None, inp: BaseModel | None) -> NodeResult:
    return await _prototype(inp, with_file=True)


async def _prototype(inp: BaseModel | None, *, with_file: bool) -> NodeResult:
    if not admitted() or not isinstance(inp, TaskInput):
        return failure("无法在此组织派发原型。")
    current = context.current()
    auth = current.auth
    endpoint = os.environ["GAME_WB_ENDPOINT"]
    flow = "agenticos-playable-prototype"
    first, separator, brief = inp.brief.partition("\n")
    try:
        if not separator or not first.startswith("项目 ID："):
            return failure("缺少启动时关联的项目 ID。")
        project_id = UUID(first.removeprefix("项目 ID："))
    except ValueError:
        return failure("启动时关联的项目 ID 无效。")
    if current.project_id is not None and project_id != current.project_id:
        return failure("原型任务的项目与当前工作流运行不一致。")
    digest = hashlib.sha256(brief.encode()).hexdigest()
    # Published v1 runs may already be waiting on their original task. Their
    # identity must not change when a newer node version is deployed.
    version = "v3" if with_file else "v2"
    intent = f"agenticos-playable-v3:{digest}" if with_file else brief[:160]
    slug = "agenticos-" + str(uuid5(NAMESPACE_URL, f"{project_id}:playable-{version}:{digest}"))
    path = f"api/tasks/{slug}"
    try:
        async with get_worker_db_context() as db:
            await ProjectService(db).get(auth, project_id, perm=Perm.PROJECTS_USE)
            key = await OrganizationSecretService(db).open_for_address(
                auth, UUID(os.environ["GAME_WB_SECRET"]), endpoint
            )
            if not isinstance(key, ApiKeySecret):
                return failure("Workbench 连接需要 API 令牌。")
        async with httpx.AsyncClient(
            base_url=endpoint,
            headers={"Authorization": f"Bearer {key.api_key.get_secret_value()}"},
            trust_env=False,
            timeout=15,
        ) as client:
            res = await client.get(path)
            if res.status_code == 404:
                created = await client.post(
                    "api/tasks",
                    data={"slug": slug, "workflow": flow, "intent": intent},
                    files={"handoff": ("agenticos-handoff.md", brief.encode(), "text/markdown")},
                )
                if created.status_code != 409:
                    created.raise_for_status()
                res = await client.get(path)
            detail = res.raise_for_status().json()
            if detail["task"]["workflow"] != flow or detail["task"]["intent"] != intent:
                return failure("任务与已批准需求不匹配。")
            job = detail.get("job") or {}
            status = (detail.get("status") or {}).get("status")
            if not job and status in {None, "idle"}:
                (await client.post(path + "/run")).raise_for_status()
            if (
                status == "failed"
                or job.get("state") in {"failed", "cancelled"}
                or (job.get("state") == "finished" and job.get("returncode") not in {0, None})
            ):
                return failure(f"Workbench 任务 {slug} 未能交付候选，请检查该任务的构建记录。")
            if status != "completed":
                return Waiting(
                    reason="timer",
                    resume_token=str(current.node_run_id),
                    resume_at=datetime.now(UTC) + timedelta(seconds=15),
                )
            receipt = Receipt.model_validate(
                (await client.get(path + "/artifacts/artifacts/candidate.json"))
                .raise_for_status()
                .json()
            )
            candidate = (
                (await client.get(path + "/artifacts/artifacts/candidate.html"))
                .raise_for_status()
                .content
            )
            if (
                receipt.task != slug
                or len(candidate) > 2_000_000
                or hashlib.sha256(candidate).hexdigest() != receipt.sha256
            ):
                return failure("候选文件与 Workbench 回执不一致。")
        async with get_worker_db_context() as db:
            svc = ProjectService(db)
            await svc.add_file(
                auth, project_id, path=f"prototype-{receipt.sha256}.html", data=candidate
            )
            await svc.add_file(
                auth, project_id, path=f"{slug}.json", data=receipt.model_dump_json().encode()
            )
        query = urlencode(
            {
                "project": project_id,
                "org": auth.organization_id,
                "version": receipt.sha256,
                "run": current.workflow_run_id,
                "workflow": current.workflow_id,
            }
        )
        playtest_path = "/game-playtest" if with_file else "/game-playtest.html"
        url = f"{playtest_path}?{query}"
        pointer = f"# 原型试玩\n\n[打开候选并填写试玩反馈](http://localhost:3000{url})\n\nWorkbench 候选 {receipt.sha256}\n"
        async with get_worker_db_context() as db:
            await ProjectService(db).add_file(
                auth, project_id, path=f"试玩入口-{receipt.sha256[:12]}.md", data=pointer.encode()
            )
        if with_file:
            file = await files.save(candidate, content_type="text/html", filename="candidate.html")
            return Completed(
                output=PlayableWithFile(
                    project_id=project_id, task=slug, sha256=receipt.sha256, url=url, file=file
                )
            )
        return Completed(
            output=Playable(project_id=project_id, task=slug, sha256=receipt.sha256, url=url)
        )
    except AppException as exc:
        return Failed(error=workflow_error(exc, retryable=False))
    except (httpx.HTTPError, ValidationError, KeyError, ValueError) as exc:
        return failure(f"Workbench 任务 {slug} 的交付读取失败 ({type(exc).__name__})。")


# Published versions share the catalog copy keyed by their stable node ID.
_PROTOTYPE_NAME = "Build a prototype in Workbench"
_PROTOTYPE_DESCRIPTION = "Send the brief to Workbench and return the playable candidate."


for node_id, name, description, ins, outs, handler in (
    (
        "workbench.project",
        "Create or link a project",
        "Find a project by ID or name, or create it when permitted.",
        ProjectInput,
        ProjectOutput,
        project,
    ),
    (
        "workbench.prototype",
        _PROTOTYPE_NAME,
        _PROTOTYPE_DESCRIPTION,
        TaskInput,
        Playable,
        prototype,
    ),
):
    register(
        NodeDefinition(
            id=node_id,
            version=1,
            name=name,
            description=description,
            category="workbench",
            kind="action",
            config_schema=None,
            input_schema=ins,
            output_schema=outs,
            ports=(Port("in", "In", "input"), Port("out", "Out", "output", outs)),
            effect_kind="write",
            retry_guarantee="idempotent",
            handler=handler,
        )
    )


register(
    NodeDefinition(
        id="workbench.prototype",
        version=2,
        name=_PROTOTYPE_NAME,
        description=_PROTOTYPE_DESCRIPTION,
        category="workbench",
        kind="action",
        config_schema=None,
        input_schema=TaskInput,
        output_schema=PlayableWithFile,
        ports=(Port("in", "In", "input"), Port("out", "Out", "output", PlayableWithFile)),
        effect_kind="write",
        retry_guarantee="at_least_once",
        handler=prototype_with_file,
    )
)

from app.workflows.nodes import candidate_rework as _candidate_rework  # noqa: F401 - registers nodes
