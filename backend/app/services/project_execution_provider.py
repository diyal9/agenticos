"""Native APIs for the two mobile-game execution surfaces."""

import os
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from pydantic import BaseModel, Field, HttpUrl, ValidationError

from app.core.config import settings
from app.core.exceptions import ExternalServiceError
from app.schemas.project_flow import (
    ExecutionAttention,
    ExecutionRecord,
    ExecutionStep,
    ExecutionView,
    WebBuildReceipt,
)

ProviderKey = Literal["prototype", "production"]


class ProviderSettings(BaseModel):
    endpoint: HttpUrl
    browser_url: HttpUrl | None = None
    token_secret_id: UUID | None = None
    workflow: str | None = None
    require_signed_package: bool = False


@dataclass(frozen=True)
class SignedPackage:
    sha256: str
    data: bytes


class ExecutionSettings(BaseModel):
    organization_id: UUID
    prototype: ProviderSettings | None = None
    production: ProviderSettings | None = None
    production_projects: dict[UUID, ProviderSettings] = Field(default_factory=dict)


def provider_for(
    organization: UUID, key: str, project_id: UUID | None = None
) -> ProviderSettings | None:
    raw = os.environ.get("AGENTICOS_GAME_EXECUTION")
    if not raw or key not in {"prototype", "production"}:
        return None
    try:
        settings = ExecutionSettings.model_validate_json(raw)
    except ValidationError as exc:
        raise ExternalServiceError(
            message="Invalid game workbench configuration", details={}
        ) from exc
    if settings.organization_id != organization:
        return None
    if key == "prototype":
        return settings.prototype
    if project_id is not None:
        return settings.production_projects.get(project_id)
    return settings.production


class ForgeProject(BaseModel):
    id: UUID
    name: str


class ForgeFlow(BaseModel):
    stage: str
    status: str
    revision: int


class ForgeConversation(BaseModel):
    id: UUID


class WorkbenchTask(BaseModel):
    slug: str
    intent: str | None = None


class WorkbenchNode(BaseModel):
    label_zh: str | None = None
    type: str | None = None


class WorkbenchEdge(BaseModel):
    source: str = Field(alias="from")
    target: str = Field(alias="to")


class WorkbenchGraph(BaseModel):
    steps: dict[str, WorkbenchNode] = Field(default_factory=dict)
    edges: list[WorkbenchEdge] = Field(default_factory=list)


class WorkbenchStatus(BaseModel):
    status: str = "idle"
    steps: dict[str, str] = Field(default_factory=dict)
    step_order: list[str] = Field(default_factory=list)


class WorkbenchJob(BaseModel):
    state: str
    returncode: int | None = None


class WorkbenchAttention(BaseModel):
    node: str


class WorkbenchDetail(BaseModel):
    task: WorkbenchTask
    workflow_ui: WorkbenchGraph | None = None
    status: WorkbenchStatus | None = None
    job: WorkbenchJob | None = None
    pending_gates: list[WorkbenchAttention] = Field(default_factory=list)
    pending_clarifications: list[WorkbenchAttention] = Field(default_factory=list)
    gates_awaiting_resume: list[WorkbenchAttention] = Field(default_factory=list)


class ExecutionProvider:
    def __init__(self, settings: ProviderSettings, token: str | None) -> None:
        self.settings = settings
        self.headers = {"Authorization": f"Bearer {token}"} if token else {}

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=str(self.settings.endpoint),
            headers=self.headers,
            timeout=10,
            trust_env=False,
            follow_redirects=False,
        )

    async def start(
        self, key: str, execution_id: str, brief: str, package: SignedPackage | None = None
    ) -> str:
        try:
            async with self._client() as client:
                if key == "prototype":
                    return await self._forge(client, execution_id, brief)
                return await self._workbench(client, execution_id, brief, package)
        except (httpx.HTTPError, ValidationError, ValueError) as exc:
            raise ExternalServiceError(
                message="The specialist workbench could not confirm this request",
                details={"milestone": key},
            ) from exc

    async def _forge(self, client: httpx.AsyncClient, execution_id: str, brief: str) -> str:
        projects = (await client.get("projects")).raise_for_status().json()
        existing = [item for item in projects if item.get("name") == execution_id]
        if not existing:
            response = await client.post(
                "projects",
                json={
                    "name": execution_id,
                    "type": "web-game",
                    "intent": "create",
                    "creationRequest": {"mode": "guided", "prompt": brief},
                },
            )
            existing = [response.raise_for_status().json()]
        project = ForgeProject.model_validate(existing[0])
        path = f"projects/{project.id}"
        flow = ForgeFlow.model_validate(
            (await client.get(f"{path}/creation-flow")).raise_for_status().json()
        )
        if flow.stage == "gameplay" and flow.status == "idle":
            conversations = (await client.get(f"{path}/conversations")).raise_for_status().json()
            if not conversations:
                response = await client.post(f"{path}/conversations", json={})
                conversations = [response.raise_for_status().json()]
            conversation = ForgeConversation.model_validate(conversations[0])
            (
                await client.post(
                    f"{path}/creation-flow/actions",
                    json={
                        "action": "initialize",
                        "revision": flow.revision,
                        "conversationId": str(conversation.id),
                        "locale": "zh-CN",
                    },
                )
            ).raise_for_status()
        return str(project.id)

    async def _workbench(
        self, client: httpx.AsyncClient, slug: str, brief: str, package: SignedPackage | None
    ) -> str:
        path = f"api/tasks/{slug}"
        before = await client.get(path)
        if before.status_code == 404:
            files = {"handoff": ("agenticos-handoff.md", brief.encode(), "text/markdown")}
            if package is not None:
                files["prototype"] = (
                    f"prototype-{package.sha256}.zip",
                    package.data,
                    "application/zip",
                )
            response = await client.post(
                "api/tasks",
                data={"slug": slug, "workflow": self.settings.workflow or "", "intent": brief},
                files=files,
            )
            if response.status_code != 409:
                response.raise_for_status()
            before = await client.get(path)
        detail = WorkbenchDetail.model_validate(before.raise_for_status().json())
        if detail.task.intent != brief:
            raise ValueError("Workbench returned a task with a different handoff")
        if detail.job is None and (detail.status is None or detail.status.status == "idle"):
            (await client.post(f"{path}/run")).raise_for_status()
        return slug

    async def read(self, key: str, receipt: ExecutionRecord) -> ExecutionView:
        base = self.settings.browser_url
        if key == "prototype":
            path = f"projects/{receipt.external_id}/creation-flow"
            fragment = f"/projects/{receipt.external_id}"
        else:
            path = f"api/tasks/{receipt.external_id}"
            fragment = ""
        url = urlsplit(str(base))._replace(fragment=fragment).geturl() if base else None
        view = ExecutionView.model_validate(
            {**receipt.model_dump(), "status": "unavailable", "url": url}
        )
        try:
            async with self._client() as client:
                payload = (await client.get(path)).raise_for_status().json()
            if key == "prototype":
                flow = ForgeFlow.model_validate(payload)
                view.status = flow.status
                view.steps = [ExecutionStep(id=flow.stage, title=flow.stage, status=flow.status)]
            else:
                detail = WorkbenchDetail.model_validate(payload)
                view.status = workbench_state(detail)
                view.steps = workbench_steps(detail)
                view.attention = workbench_attention(detail, view.status)
                if self.settings.require_signed_package and view.status in {
                    "finished",
                    "completed",
                }:
                    view.build_receipt = await self._build_receipt(path, receipt)
            view.checked_at = datetime.now(UTC)
        except httpx.HTTPError, ValidationError, ValueError:
            return view
        return view

    async def _build_receipt(self, path: str, execution: ExecutionRecord) -> WebBuildReceipt | None:
        try:
            async with self._client() as client:
                response = await client.get(f"{path}/artifacts/artifacts/web-release.json")
                receipt = WebBuildReceipt.model_validate_json(response.raise_for_status().content)
        except httpx.HTTPError, ValidationError:
            return None
        if (
            receipt.task == execution.external_id
            and receipt.signed_versions == execution.input_versions
            and receipt.prototype_sha256 == execution.prototype_sha256
        ):
            return receipt
        return None

    async def web_build_bytes(self, receipt: WebBuildReceipt) -> bytes:
        """Fetch the exact build verified by the receipt within the project's upload limit."""
        path = f"api/tasks/{receipt.task}/artifacts/artifacts/web-release.zip"
        limit = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
        data = bytearray()
        try:
            async with self._client() as client, client.stream("GET", path) as response:
                response.raise_for_status()
                async for chunk in response.aiter_bytes():
                    if len(data) + len(chunk) > limit:
                        raise ExternalServiceError(
                            message="The Workbench build exceeds the project file limit", details={}
                        )
                    data.extend(chunk)
        except httpx.HTTPError as exc:
            raise ExternalServiceError(
                message="Workbench could not deliver the build ZIP", details={}
            ) from exc
        if sha256(data).hexdigest() != receipt.build_sha256:
            raise ExternalServiceError(
                message="The Workbench build ZIP does not match its receipt", details={}
            )
        return bytes(data)


def workbench_state(detail: WorkbenchDetail) -> str:
    if detail.job:
        if detail.job.state == "finished" and detail.job.returncode == 2:
            return "parked"
        if detail.job.state == "finished" and detail.job.returncode:
            return "failed"
        return detail.job.state
    return detail.status.status if detail.status else "idle"


def workbench_steps(detail: WorkbenchDetail) -> list[ExecutionStep]:
    status = detail.status or WorkbenchStatus()
    graph = detail.workflow_ui or WorkbenchGraph()
    nodes = graph.steps
    order = dict.fromkeys([*status.step_order, *nodes, *status.steps])
    return [
        ExecutionStep(
            id=key,
            title=(nodes[key].label_zh or key) if key in nodes else key,
            status=status.steps.get(key, "pending"),
            dependencies=[edge.source for edge in graph.edges if edge.target == key],
        )
        for key in order
        if key not in nodes or nodes[key].type != "terminal"
    ]


def workbench_attention(detail: WorkbenchDetail, state: str) -> list[ExecutionAttention]:
    if state in {"finished", "completed", "failed", "cancelled"}:
        return []
    return [
        *(ExecutionAttention(step_id=item.node, kind="approval") for item in detail.pending_gates),
        *(
            ExecutionAttention(step_id=item.node, kind="clarification")
            for item in detail.pending_clarifications
        ),
        *(
            ExecutionAttention(step_id=item.node, kind="resume")
            for item in detail.gates_awaiting_resume
        ),
    ]
