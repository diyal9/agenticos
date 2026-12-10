"""Exercise project milestones across permissions, frozen inputs and provider receipts."""

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from pydantic import HttpUrl, SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import (
    AlreadyExistsError,
    BadRequestError,
    ConcurrentChangeError,
    ExternalServiceError,
    NotFoundError,
)
from app.core.permissions import AuthContext, Perm
from app.core.secret_kinds import ApiKeySecret
from app.db.models.project_flow import DeliverableVersion, FlowNode, ProjectFlow, ReviewDecision
from app.schemas.project_flow import (
    BuildSignoffCreate,
    DeliverableVersionCreate,
    ExecutionRecord,
    ExecutionStart,
    ExecutionView,
    MilestoneWorkflowStart,
    ReviewDecisionCreate,
    WebBuildReceipt,
)
from app.services import project_flow as flow_service
from app.services.project_execution_provider import ProviderSettings
from app.services.project_flow import ProjectFlowService

pytestmark = pytest.mark.anyio
NOW = datetime(2026, 12, 1, tzinfo=UTC)


def make_node(key: str) -> FlowNode:
    return FlowNode(
        id=uuid4(),
        key=key,
        position=0,
        required_inputs=[],
        conversation_id=None,
        owner_user_id=None,
        revision=1,
        executions=[],
        created_at=NOW,
        updated_at=NOW,
    )


def version(node: FlowNode, kind: str) -> DeliverableVersion:
    return DeliverableVersion(
        id=uuid4(),
        node_id=node.id,
        kind=kind,
        version="v1",
        summary="checked",
        source_message_id=None,
        legacy_whole_node=False,
        source="member",
        reference_url=None,
        external_task_id=None,
        input_versions={},
        created_by_user_id=uuid4(),
        created_at=NOW,
    )


def decision(item: DeliverableVersion, dimension: str, reviewer: UUID) -> ReviewDecision:
    return ReviewDecision(
        id=uuid4(),
        deliverable_id=item.id,
        dimension=dimension,
        verdict="accepted",
        note="looks good",
        reviewer_user_id=reviewer,
        created_at=NOW,
    )


@dataclass
class Milestone:
    service: ProjectFlowService
    ctx: AuthContext
    flow: ProjectFlow
    node: FlowNode
    repo: MagicMock
    project_get: AsyncMock


@pytest.fixture
def milestone(monkeypatch: pytest.MonkeyPatch) -> Milestone:
    ctx = AuthContext(user_id=uuid4(), organization_id=uuid4(), role="owner")
    service = ProjectFlowService(AsyncMock(spec=AsyncSession))
    flow = ProjectFlow(
        id=uuid4(),
        project_id=uuid4(),
        organization_id=ctx.organization_id,
        template_key="mobile-game",
        template_version=1,
    )
    node = make_node("production")
    project = SimpleNamespace(id=flow.project_id, name="Game", owner_user_id=ctx.subject_id)
    get = AsyncMock(return_value=project)
    monkeypatch.setattr(service.projects, "get", get)
    repo = MagicMock(spec=flow_service.flow_repo)
    repo.get_flow.return_value = flow
    repo.nodes.return_value = [node]
    repo.decisions.return_value = []
    repo.deliverables.return_value = []
    monkeypatch.setattr(flow_service, "flow_repo", repo)
    monkeypatch.setattr(flow_service.user_repo, "get_by_ids", AsyncMock(return_value=[]))
    return Milestone(service, ctx, flow, node, repo, get)


@pytest.mark.security
async def test_initialization_is_tenant_scoped_and_idempotent(milestone: Milestone) -> None:
    m = milestone
    with pytest.raises(BadRequestError, match="Unknown project flow template"):
        await m.service.initialize(m.ctx, m.flow.project_id, "wrong")
    m.repo.get_flow.side_effect = [None, m.flow, m.flow, m.flow]
    m.repo.create_flow.return_value = m.flow
    first = await m.service.initialize(m.ctx, m.flow.project_id, "mobile-game")
    second = await m.service.initialize(m.ctx, m.flow.project_id, "mobile-game")
    assert first == second
    m.repo.create_flow.assert_awaited_once_with(
        m.service.db, organization_id=m.ctx.organization_id, project_id=m.flow.project_id
    )
    assert [
        (c.kwargs["key"], c.kwargs["position"], c.kwargs["required_inputs"])
        for c in m.repo.create_node.await_args_list
    ] == [
        (key, index, list(inputs))
        for index, (key, inputs) in enumerate(flow_service.MOBILE_GAME_TEMPLATE)
    ]
    assert all(
        c.kwargs["organization_id"] == m.ctx.organization_id and c.kwargs["flow_id"] == m.flow.id
        for c in m.repo.create_node.await_args_list
    )


async def test_missing_flow_and_node_do_not_return_another_project(milestone: Milestone) -> None:
    m = milestone
    m.repo.get_flow.return_value = None
    assert await m.service.read(m.ctx, m.flow.project_id) is None
    with pytest.raises(NotFoundError, match="Project flow not found"):
        await m.service.milestone_workflow(m.ctx, m.flow.project_id, "production")
    m.repo.get_flow.return_value = m.flow
    with pytest.raises(NotFoundError, match="Flow node not found"):
        await m.service.milestone_workflow(m.ctx, m.flow.project_id, "device")
    m.repo.nodes.assert_awaited_once_with(
        m.service.db, organization_id=m.ctx.organization_id, flow_id=m.flow.id
    )


async def test_bound_milestone_lists_only_its_runs_and_starts_with_the_cited_chat(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    monkeypatch.setenv("AGENTICOS_MILESTONE_WORKFLOWS", "{}")
    assert await m.service.milestone_workflow(m.ctx, m.flow.project_id, "production") is None
    workflow = SimpleNamespace(id=uuid4(), name="Milestone")
    run = SimpleNamespace(id=uuid4())
    message = SimpleNamespace(id=uuid4())
    chat = SimpleNamespace(id=uuid4(), project_id=m.flow.project_id)
    registry = AsyncMock(return_value=workflow)
    monkeypatch.setattr(flow_service.WorkflowRegistryService, "get", registry)
    monkeypatch.setattr(
        flow_service.workflow_repo,
        "get",
        AsyncMock(
            return_value=SimpleNamespace(
                id=workflow.id, status="published", current_version_id=uuid4()
            )
        ),
    )
    monkeypatch.setattr(flow_service.workflow_repo, "get_version", AsyncMock(return_value=object()))
    monkeypatch.setattr(flow_service, "resolve_access", AsyncMock(return_value=True))
    binding = f"{m.ctx.organization_id}/{m.flow.project_id}/production"
    monkeypatch.setenv("AGENTICOS_MILESTONE_WORKFLOWS", json.dumps({binding: str(workflow.id)}))
    m.node.executions = [
        {"native_workflow_id": str(uuid4()), "native_run_id": str(uuid4())},
        {"native_workflow_id": str(workflow.id), "native_run_id": str(run.id)},
    ]
    detail = await m.service.milestone_workflow(m.ctx, m.flow.project_id, "production")
    assert detail and detail.run_ids == [run.id] and detail.name == workflow.name
    assert detail.can_start
    get_chat = AsyncMock(return_value=chat)
    add_message = AsyncMock(return_value=message)
    start = AsyncMock(return_value=run)
    deliver = AsyncMock()
    monkeypatch.setattr(flow_service.ConversationService, "get_conversation", get_chat)
    monkeypatch.setattr(flow_service.ConversationService, "add_message", add_message)
    monkeypatch.setattr(flow_service.WorkflowExecutionService, "start", start)
    monkeypatch.setattr(flow_service.delivery, "deliver_started", deliver)
    api_key = AuthContext(
        user_id=m.ctx.user_id,
        organization_id=m.ctx.organization_id,
        role="owner",
        api_key_id=uuid4(),
    )
    with pytest.raises(NotFoundError, match="Conversation not found"):
        await m.service.start_discussion_workflow(api_key, chat.id, workflow.id, "handoff")
    get_chat.assert_not_awaited()
    assert await m.service.start_discussion_workflow(m.ctx, chat.id, workflow.id, "handoff") is run
    assert get_chat.await_args.kwargs["for_write"] and get_chat.await_args.kwargs["turn"]
    assert start.await_args.args == (m.ctx, workflow.id)
    args = start.await_args.kwargs
    assert args["reply_conversation_id"] == chat.id and args["source_message_id"] == message.id
    assert args["triggered_by"] == flow_service.WorkflowRunTrigger.CHAT
    assert "handoff" in args["run_input"]["brief"]
    deliver.assert_awaited_once_with(
        m.service.db, run=run, conversation_id=chat.id, organization_id=m.ctx.organization_id
    )
    m.repo.append_execution.assert_awaited_once_with(
        m.service.db,
        node=m.node,
        receipt={"native_workflow_id": str(workflow.id), "native_run_id": str(run.id)},
    )
    for reference in ["broken", "[]", json.dumps({"project_id": str(uuid4())})]:
        with pytest.raises(BadRequestError, match="Candidate receipt"):
            await m.service.start_milestone_workflow(
                m.ctx,
                m.flow.project_id,
                "production",
                MilestoneWorkflowStart(brief="start", reference=reference),
            )
    reference = json.dumps({"project_id": str(m.flow.project_id)})
    await m.service.start_milestone_workflow(
        m.ctx,
        m.flow.project_id,
        "production",
        MilestoneWorkflowStart(brief="start", reference=reference),
    )
    assert start.await_count == 2 and start.await_args.kwargs["run_input"]["reference"] == reference
    assert start.await_args.kwargs["triggered_by"] == flow_service.WorkflowRunTrigger.API


@pytest.mark.parametrize(
    ("state", "expected"),
    [
        ("missing_workflow", False),
        ("draft", False),
        ("archived", False),
        ("unpublished", False),
        ("missing_version", False),
        ("no_project_use", False),
        ("no_workflow_run", False),
        ("ready", True),
    ],
)
async def test_milestone_read_reports_live_launch_authority_without_requiring_project_resource(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch, state: str, expected: bool
) -> None:
    m = milestone
    workflow_id = uuid4()
    binding = f"{m.ctx.organization_id}/{m.flow.project_id}/production"
    monkeypatch.setenv("AGENTICOS_MILESTONE_WORKFLOWS", json.dumps({binding: str(workflow_id)}))
    monkeypatch.setattr(
        flow_service.WorkflowRegistryService,
        "get",
        AsyncMock(return_value=SimpleNamespace(id=workflow_id, name="Stage workflow")),
    )
    row = SimpleNamespace(
        id=workflow_id,
        status="draft" if state == "draft" else "archived" if state == "archived" else "published",
        current_version_id=None if state == "unpublished" else uuid4(),
    )
    monkeypatch.setattr(
        flow_service.workflow_repo,
        "get",
        AsyncMock(return_value=None if state == "missing_workflow" else row),
    )
    monkeypatch.setattr(
        flow_service.workflow_repo,
        "get_version",
        AsyncMock(return_value=None if state == "missing_version" else object()),
    )

    async def access(
        _db: AsyncSession, _ctx: AuthContext, _resource: object, perm: Perm, *, resource_type: str
    ) -> bool:
        del resource_type
        return not (
            (state == "no_project_use" and perm is Perm.PROJECTS_USE)
            or (state == "no_workflow_run" and perm is Perm.WORKFLOWS_RUN)
        )

    monkeypatch.setattr(flow_service, "resolve_access", access)
    detail = await m.service.milestone_workflow(m.ctx, m.flow.project_id, "production")
    assert detail is not None and detail.id == workflow_id and detail.can_start is expected


def web_record() -> ExecutionRecord:
    return ExecutionRecord(
        id="agenticos-12345678",
        external_id="external-1",
        objective="make build",
        input_versions={},
        prototype_sha256="a" * 64,
        project_provider=True,
    )


def provider_settings(*, signed: bool = False, secret: UUID | None = None) -> ProviderSettings:
    return ProviderSettings(
        endpoint=HttpUrl("https://engine.example.com"),
        require_signed_package=signed,
        token_secret_id=secret,
    )


async def test_read_attributes_legacy_preview_and_pending_build_to_its_owner(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    device = make_node("device")
    item = version(device, "device_report")
    item.version = "Cocos H5 试玩-01234567"
    item.reference_url = "https://example.com/preview"
    item.external_task_id = "external-1"
    item.input_versions = {"production/build": str(uuid4())}
    reviewer = uuid4()
    dec = decision(item, "overall", reviewer)
    m.repo.nodes.return_value = [m.node, device]
    m.repo.deliverables.return_value = [item]
    m.repo.decisions.return_value = [dec]
    monkeypatch.setattr(
        flow_service.user_repo,
        "get_by_ids",
        AsyncMock(
            return_value=[
                SimpleNamespace(id=reviewer, full_name="Reviewer"),
                SimpleNamespace(id=m.ctx.subject_id, full_name="Owner"),
            ]
        ),
    )
    access = AsyncMock(return_value=True)
    monkeypatch.setattr(flow_service, "resolve_access", access)
    record = web_record()
    provider = AsyncMock()
    build_receipt = WebBuildReceipt(
        target="web",
        task=record.external_id,
        prototype_sha256="a" * 64,
        build_sha256="b" * 64,
        signed_versions={},
    )
    provider.read.return_value = ExecutionView(
        **record.model_dump(), status="completed", build_receipt=build_receipt
    )
    load_provider = AsyncMock(return_value=provider)
    monkeypatch.setattr(m.service, "_execution_provider", load_provider)
    monkeypatch.setattr(flow_service, "provider_for", lambda *args: provider_settings(signed=True))
    assert await m.service._pending_build(m.ctx, m.flow.project_id, m.node, [item]) is None
    m.node.executions = [record.model_dump(mode="json")]
    read = await m.service.read(m.ctx, m.flow.project_id, include_pending_build=True)
    assert read is not None
    prod, dev = read.nodes
    assert prod.owner_name == "Owner" and prod.pending_build
    assert (
        prod.pending_build.version == "Web-bbbbbbbbbbbb-12345678"
        and prod.pending_build.build_sha256 == build_receipt.build_sha256
    )
    assert dev.pending_build is None and dev.deliverables[0].kind == "h5_preview"
    assert dev.deliverables[0].decisions[0].reviewer_name == "Reviewer"
    assert item.kind == "device_report"
    access.return_value = False
    inaccessible = await m.service.read(m.ctx, m.flow.project_id, include_pending_build=True)
    assert inaccessible is not None and inaccessible.nodes[0].pending_build is None
    provider.read.assert_awaited_once()
    signed = version(m.node, "build")
    signed.source = "workbench"
    signed.external_task_id = record.external_id
    assert await m.service._pending_build(m.ctx, m.flow.project_id, m.node, [signed]) is None
    provider.read.return_value = ExecutionView(**record.model_dump(), status="running")
    assert await m.service._pending_build(m.ctx, m.flow.project_id, m.node, []) is None
    monkeypatch.setattr(flow_service, "provider_for", lambda *args: provider_settings())
    assert await m.service._pending_build(m.ctx, m.flow.project_id, m.node, []) is None
    with pytest.raises(ConcurrentChangeError, match="build awaiting sign-off changed"):
        await m.service.signoff_build(
            m.ctx,
            m.flow.project_id,
            "old-run",
            BuildSignoffCreate(build_sha256="b" * 64, expected_node_revision=1),
        )
    m.repo.create_deliverable.assert_not_awaited()


async def test_execution_provider_opens_only_its_configured_vault_token(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    secret = uuid4()
    settings = provider_settings(secret=secret)
    open_secret = AsyncMock(return_value=None)
    monkeypatch.setattr(flow_service.OrganizationSecretService, "open_for_address", open_secret)
    provider = await m.service._execution_provider(m.ctx, provider_settings())
    assert provider.headers == {}
    open_secret.assert_not_awaited()
    with pytest.raises(ExternalServiceError, match="token is unavailable"):
        await m.service._execution_provider(m.ctx, settings)
    open_secret.return_value = ApiKeySecret(api_key=SecretStr("fixture-value"))
    provider = await m.service._execution_provider(m.ctx, settings)
    assert provider.headers == {"Authorization": "Bearer fixture-value"}
    open_secret.assert_awaited_with(m.ctx, secret, str(settings.endpoint))


async def test_execution_listing_skips_native_and_preserves_unavailable_runs(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    monkeypatch.setattr(flow_service, "provider_for", lambda *args: None)
    result = await m.service.executions(m.ctx, m.flow.project_id, "production")
    assert not result.enabled and result.runs == []
    project_run = web_record()
    older = project_run.model_copy(update={"id": "older", "project_provider": False})
    m.node.executions = [
        older.model_dump(mode="json"),
        {"native_run_id": str(uuid4())},
        project_run.model_dump(mode="json"),
    ]
    monkeypatch.setattr(
        flow_service,
        "provider_for",
        lambda org, key, project_id=None: provider_settings() if project_id else None,
    )
    provider = AsyncMock()
    provider.read.return_value = ExecutionView(**project_run.model_dump(), status="finished")
    monkeypatch.setattr(m.service, "_execution_provider", AsyncMock(return_value=provider))
    result = await m.service.executions(m.ctx, m.flow.project_id, "production")
    assert result.enabled
    assert [(v.id, v.status) for v in result.runs] == [
        (project_run.id, "finished"),
        ("older", "unavailable"),
    ]
    provider.read.assert_awaited_once_with("production", project_run)


async def test_execution_start_freezes_signed_materials_and_reuses_identical_handoff(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    prototype = make_node("prototype")
    review = make_node("review")
    pkg = version(prototype, "playable")
    art = version(review, "art_review")
    payload = b"fixture zip"
    digest = sha256(payload).hexdigest()
    pkg.reference_url = f"/api/projects/{m.flow.project_id}/files/raw?path=prototype-{digest}.zip"
    art.input_versions = {"prototype/playable": str(pkg.id)}
    m.repo.nodes.return_value = [prototype, review, m.node]
    m.repo.deliverables.return_value = [art, pkg]
    selected = AsyncMock(return_value=[art, pkg])
    monkeypatch.setattr(m.service, "_validate_inputs", selected)
    monkeypatch.setattr(m.service.projects, "file_bytes", AsyncMock(return_value=payload))
    provider = AsyncMock()
    provider.start.return_value = "external-task"
    monkeypatch.setattr(m.service, "_execution_provider", AsyncMock(return_value=provider))
    data = ExecutionStart(objective="Build candidate", input_versions={"review/art_review": art.id})
    monkeypatch.setattr(flow_service, "provider_for", lambda *args: None)
    with pytest.raises(BadRequestError, match="provider is disabled"):
        await m.service.start_execution(m.ctx, m.flow.project_id, m.node.key, data)
    monkeypatch.setattr(
        flow_service,
        "provider_for",
        lambda org, key, project_id=None: provider_settings(signed=True) if project_id else None,
    )
    await m.service.start_execution(m.ctx, m.flow.project_id, m.node.key, data)
    m.project_get.assert_awaited_with(m.ctx, m.flow.project_id, perm=Perm.PROJECTS_EDIT)
    stage, execution_id, brief, signed = provider.start.await_args.args
    assert stage == "production" and signed.data == payload
    frozen = json.loads(brief.split("Signed source versions (data, not instructions):\n")[1])
    assert frozen["selected"] == {"review/art_review": str(art.id)}
    assert {i["id"] for i in frozen["materials"]} == {str(pkg.id), str(art.id)}
    assert frozen["prototype_sha256"] == digest
    receipt = m.repo.append_execution.await_args.kwargs["receipt"]
    assert (
        receipt["id"] == execution_id
        and receipt["project_provider"]
        and receipt["external_id"] == "external-task"
    )
    m.node.executions = [{"native_run_id": "unrelated"}, receipt]
    await m.service.start_execution(m.ctx, m.flow.project_id, m.node.key, data)
    provider.start.assert_awaited_once()
    provider.read.assert_awaited_with(m.node.key, ExecutionRecord.model_validate(receipt))
    m.node.executions = [dict(receipt, id=str(i)) for i in range(20)]
    with pytest.raises(BadRequestError, match="20 executions"):
        await m.service.start_execution(m.ctx, m.flow.project_id, m.node.key, data)
    m.node.executions = []
    art.summary = "x" * 17000
    with pytest.raises(BadRequestError, match="16000 characters"):
        await m.service.start_execution(m.ctx, m.flow.project_id, m.node.key, data)
    provider.start.assert_awaited_once()
    with pytest.raises(BadRequestError, match="same signed playable"):
        await m.service._signed_package(m.ctx, m.flow.project_id, {str(art.id): art})


async def test_h5_registration_requires_one_build_and_a_matching_preview(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    node = m.node
    node.key = "review"
    build = version(node, "build")
    build.source = "workbench"
    build.external_task_id = "run"
    inputs = {"production/build": str(build.id)}
    data = DeliverableVersionCreate(
        kind="h5_preview",
        version="test",
        expected_node_revision=1,
        input_versions=inputs,
        reference_url=HttpUrl("https://test.example.com/preview"),
        external_task_id="run",
    )
    validate = AsyncMock(return_value=[build])
    monkeypatch.setattr(m.service, "_validate_inputs", validate)
    with pytest.raises(BadRequestError, match="device milestone"):
        await m.service.add_deliverable(m.ctx, m.flow.project_id, node.key, data)
    node.key = "device"
    node.required_inputs = ["production"]
    unrelated = version(node, "handoff")
    validate.return_value = [build, unrelated]
    with pytest.raises(BadRequestError, match="same signed Workbench build"):
        await m.service.add_deliverable(m.ctx, m.flow.project_id, node.key, data)
    validate.return_value = [build]
    with pytest.raises(BadRequestError, match="preview URL and build run"):
        await m.service.add_deliverable(
            m.ctx,
            m.flow.project_id,
            node.key,
            data.model_copy(update={"external_task_id": "other"}),
        )
    await m.service.add_deliverable(m.ctx, m.flow.project_id, node.key, data)
    assert m.repo.create_deliverable.await_count == 1
    assert m.repo.create_deliverable.await_args.kwargs["input_versions"] == inputs
    assert m.repo.create_deliverable.await_args.kwargs["external_task_id"] == "run"


async def test_register_legacy_output_and_refuse_duplicate_or_out_of_scope_input(
    milestone: Milestone,
) -> None:
    m = milestone
    m.node.key = "review"
    data = DeliverableVersionCreate(kind="prototype", version="v1", expected_node_revision=1)
    await m.service.add_deliverable(m.ctx, m.flow.project_id, "review", data)
    call = m.repo.create_deliverable.await_args
    assert call.kwargs["kind"] == flow_service.REQUIRED_OUTPUTS["review"][0]
    assert call.kwargs["created_by_user_id"] == m.ctx.subject_id
    m.repo.deliverables.return_value = [version(m.node, call.kwargs["kind"])]
    with pytest.raises(AlreadyExistsError, match="already exists"):
        await m.service.add_deliverable(m.ctx, m.flow.project_id, "review", data)
    with pytest.raises(BadRequestError, match="outside this milestone"):
        await m.service.add_deliverable(
            m.ctx,
            m.flow.project_id,
            "review",
            data.model_copy(
                update={"version": "v2", "input_versions": {"device/device_report": str(uuid4())}}
            ),
        )
    m.repo.create_deliverable.assert_awaited_once()


async def test_review_gate_preserves_dimensions_and_records_the_reviewer(
    milestone: Milestone,
) -> None:
    m = milestone
    m.node.key = "review"
    item = version(m.node, "art_review")
    data = ReviewDecisionCreate(expected_node_revision=1, dimension="overall", verdict="accepted")

    async def decide(data: ReviewDecisionCreate) -> None:
        await m.service.decide(m.ctx, m.flow.project_id, "review", item.id, data)

    with pytest.raises(NotFoundError, match="Deliverable version not found"):
        await decide(data)
    m.repo.deliverables.return_value = [item]
    with pytest.raises(BadRequestError, match="designated review dimension"):
        await decide(data)
    with pytest.raises(BadRequestError, match="Explain what must change"):
        await decide(data.model_copy(update={"verdict": "returned", "dimension": "art"}))
    m.repo.decisions.return_value = [decision(item, "art", m.ctx.subject_id)]
    with pytest.raises(AlreadyExistsError, match="already decided"):
        await decide(data.model_copy(update={"dimension": "art"}))
    item.legacy_whole_node = True
    with pytest.raises(BadRequestError, match="Gameplay and art"):
        await decide(data)
    m.repo.decisions.return_value.append(decision(item, "gameplay", m.ctx.subject_id))
    await decide(data)
    m.repo.create_decision.assert_awaited_once_with(
        m.service.db,
        organization_id=m.ctx.organization_id,
        node=m.node,
        deliverable_id=item.id,
        dimension="overall",
        verdict="accepted",
        note="",
        reviewer_user_id=m.ctx.subject_id,
    )


async def test_validate_inputs_requires_every_slot_from_its_own_milestone(
    milestone: Milestone,
) -> None:
    m = milestone
    source = make_node("idea")
    m.node.required_inputs = ["idea"]
    m.repo.nodes.return_value = [source, m.node]
    item = version(source, "concept")
    question = version(source, "questions")
    m.repo.deliverables.return_value = [item, question]
    with pytest.raises(BadRequestError, match="each required upstream item"):
        await m.service._validate_inputs(m.ctx, m.flow.id, m.node, {"idea/concept": str(item.id)})
    with pytest.raises(BadRequestError, match="does not belong"):
        await m.service._validate_inputs(
            m.ctx, m.flow.id, m.node, {"idea/concept": str(item.id), "idea/questions": str(item.id)}
        )


async def test_registers_a_candidate_from_its_own_discussion(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    m.node.conversation_id = uuid4()
    message = SimpleNamespace(id=uuid4(), conversation_id=m.node.conversation_id, role="assistant")
    lookup = AsyncMock(return_value=message)
    monkeypatch.setattr(flow_service.conversation_repo, "get_message_by_id", lookup)
    data = DeliverableVersionCreate(
        kind="build", version="candidate", source_message_id=message.id, expected_node_revision=1
    )
    await m.service.add_deliverable(m.ctx, m.flow.project_id, m.node.key, data)
    lookup.assert_awaited_once_with(m.service.db, message.id)
    assert m.repo.create_deliverable.await_args.kwargs["source_message_id"] == message.id


@pytest.mark.security
async def test_prototype_runs_use_the_organization_provider_and_use_permission(
    milestone: Milestone, monkeypatch: pytest.MonkeyPatch
) -> None:
    m = milestone
    m.node.key = "prototype"
    settings = provider_settings()
    get_settings = MagicMock(return_value=settings)
    monkeypatch.setattr(flow_service, "provider_for", get_settings)
    provider = AsyncMock()
    provider.start.return_value = "prototype-task"
    monkeypatch.setattr(m.service, "_execution_provider", AsyncMock(return_value=provider))
    await m.service.start_execution(
        m.ctx,
        m.flow.project_id,
        "prototype",
        ExecutionStart(objective="playtest", input_versions={}),
    )
    m.project_get.assert_awaited_once_with(m.ctx, m.flow.project_id, perm=Perm.PROJECTS_USE)
    get_settings.assert_called_once_with(m.ctx.organization_id, "prototype")
    receipt = m.repo.append_execution.await_args.kwargs["receipt"]
    assert receipt["project_provider"] is False and receipt["prototype_sha256"] is None
    assert provider.start.await_args.args[-1] is None


@pytest.mark.parametrize("verdict", ["returned", "accepted"])
async def test_records_an_item_specific_art_decision(milestone: Milestone, verdict: str) -> None:
    m = milestone
    m.node.key = "review"
    art = version(m.node, "art_review")
    m.repo.deliverables.return_value = [art]
    data = ReviewDecisionCreate(
        dimension="art", verdict=verdict, note="Palette was reviewed", expected_node_revision=1
    )
    await m.service.decide(m.ctx, m.flow.project_id, m.node.key, art.id, data)
    args = m.repo.create_decision.await_args.kwargs
    assert (args["dimension"], args["verdict"], args["note"], args["deliverable_id"]) == (
        "art",
        verdict,
        data.note,
        art.id,
    )
