"""The launcher shows a workflow's project only when both ends of its link are visible."""

import json
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.core.exceptions import AuthorizationError, NotFoundError
from app.core.permissions import ROLE_PERMS, AuthContext, OrgRoleName, Perm, Scope
from app.db.models.organization import OrganizationMember
from app.db.models.project_resource import ProjectResource
from app.db.models.resource_grant import ResourceGrant, Visibility
from app.db.models.workflow import Workflow
from app.db.models.workflow_run import WorkflowRun
from app.main import app
from app.repositories import project_flow as flow_repo
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_run as run_repo
from app.schemas.project_flow import MilestoneWorkflowStart
from app.services.project_flow import ProjectFlowService
from app.services.project_resources import ProjectResourceService
from app.services.workflow_execution.facade import Causation, WorkflowExecutionService
from app.services.workflow_registry import WorkflowRegistryService
from tests.integration.test_project_repo import _org, _project, _user
from tests.integration.test_workflow_calls import _callee, _caller, _graph_manual
from tests.integration.test_workflow_run_repo import _run, _workflow

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def test_launch_catalog_checks_both_ends_and_keeps_each_visible_project_link(
    db: AsyncSession, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, reader = await _user(db), await _user(db)
    org, other = await _org(db, owner=owner), await _org(db, owner=owner)
    first = await _project(db, org, owner, name="A", visibility="org")
    second = await _project(db, org, owner, name="B", visibility="private")
    hidden = await _project(db, org, owner, name="C", visibility="private")
    foreign = await _project(db, other, owner, name="Foreign", visibility="org")
    workflow = Workflow(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Run",
        slug="run",
        visibility="private",
    )
    hidden_workflow = Workflow(
        id=uuid4(),
        organization_id=org.id,
        owner_user_id=owner.id,
        name="Hidden",
        slug="hidden",
        visibility="private",
    )
    foreign_workflow = Workflow(
        id=uuid4(),
        organization_id=other.id,
        owner_user_id=owner.id,
        name="Foreign",
        slug="foreign",
        visibility="org",
    )
    db.add_all([workflow, hidden_workflow, foreign_workflow])
    await db.flush()
    db.add_all(
        [
            ProjectResource(project_id=first.id, workflow_id=workflow.id, is_entrypoint=True),
            ProjectResource(project_id=second.id, workflow_id=workflow.id),
            ProjectResource(project_id=hidden.id, workflow_id=workflow.id),
            ProjectResource(project_id=first.id, workflow_id=hidden_workflow.id),
            ProjectResource(project_id=first.id, workflow_id=foreign_workflow.id),
            ProjectResource(project_id=foreign.id, workflow_id=workflow.id),
            ResourceGrant(
                organization_id=org.id,
                subject_user_id=reader.id,
                resource_type="project",
                resource_id=second.id,
                level="read",
            ),
        ]
    )
    await db.flush()
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    monkeypatch.setitem(app.dependency_overrides, deps.get_auth_context, lambda: ctx)
    service = ProjectResourceService(db)
    monkeypatch.setitem(
        app.dependency_overrides, deps.get_project_resource_service, lambda: service
    )

    url = "/api/v1/workflows/launch-catalog"
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": []}

    db.add(
        ResourceGrant(
            organization_id=org.id,
            subject_user_id=reader.id,
            resource_type="workflow",
            resource_id=workflow.id,
            level="read",
        )
    )
    await db.flush()
    expected = [
        {
            "workflow_id": str(workflow.id),
            "project_id": str(first.id),
            "project_name": "A",
            "is_entrypoint": True,
        },
        {
            "workflow_id": str(workflow.id),
            "project_id": str(second.id),
            "project_name": "B",
            "is_entrypoint": False,
        },
    ]
    for record in expected:
        record.update(
            can_start=False,
            active_run=None,
            latest_result=None,
            unscoped_active_run=None,
            unscoped_result=None,
        )
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": expected}

    # A project grant still admits its link when the role has no project scope.
    monkeypatch.setitem(ROLE_PERMS, "workflow_reader", {Perm.WORKFLOWS_VIEW: Scope.SHARED})
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role="workflow_reader")
    response = await client.get(url)
    assert response.status_code == 200
    assert response.json() == {"bindings": expected[1:]}

    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role="")
    assert (await client.get(url)).status_code == 403


async def test_project_launch_persists_audience_and_catalog_selects_real_readable_activity(
    db: AsyncSession, client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, reader = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    project = await _project(db, org, owner, name="Private", visibility="private")
    other = await _project(db, org, owner, name="Other", visibility="org")
    graph = _graph_manual().model_dump(mode="json")
    wf = Workflow(
        id=uuid4(),
        organization_id=org.id,
        name="Tool",
        slug="tool",
        owner_user_id=owner.id,
        visibility="org",
        status="published",
        draft_graph=graph,
        live_trigger="trigger.manual",
    )
    db.add(wf)
    await db.flush()
    version = await workflow_repo.create_version(
        db,
        workflow_id=wf.id,
        organization_id=org.id,
        version=1,
        graph=graph,
        note=None,
        published_by_user_id=owner.id,
        budget_limit=None,
    )
    wf.current_version_id = version.id
    db.add_all(
        [
            ProjectResource(project_id=project.id, workflow_id=wf.id),
            ProjectResource(project_id=other.id, workflow_id=wf.id),
        ]
    )
    await db.flush()
    ctx = AuthContext(user_id=owner.id, organization_id=org.id, role=OrgRoleName.OWNER)
    monkeypatch.setitem(app.dependency_overrides, deps.get_auth_context, lambda: ctx)
    monkeypatch.setitem(
        app.dependency_overrides,
        deps.get_project_resource_service,
        lambda: ProjectResourceService(db),
    )
    monkeypatch.setitem(
        app.dependency_overrides,
        deps.get_workflow_execution_service,
        lambda: WorkflowExecutionService(db),
    )
    body = {"workflow_id": str(wf.id), "project_id": str(project.id)}
    url = "/api/v1/workflow-runs"
    catalog = "/api/v1/workflows/launch-catalog"
    result = await client.post(url, json=body)
    assert result.status_code == 201, result.text
    active = await db.get(WorkflowRun, UUID(result.json()["id"]))
    assert (
        active is not None
        and active.project_id == project.id
        and active.for_app_task
        and active.app_task_id is None
    )
    active.status = "waiting_approval"
    assert (await client.post(url, json={"workflow_id": str(wf.id)})).status_code == 201

    real = {"mode": "real", "workflow_version_id": version.id, "draft_graph_snapshot": None}
    end = await _run(db, org, wf, **real, project_id=project.id, status="succeeded")
    test = await _run(db, org, wf, project_id=project.id, status="running")
    test.created_at = datetime.now(UTC) + timedelta(hours=1)
    legacy = await _run(db, org, wf, **real, status="failed", public_origin=True)
    private_task = await _run(
        db,
        org,
        wf,
        **real,
        status="failed",
        for_app_task=True,
        execution_principal_user_id=owner.id,
    )
    private_task.created_at = datetime.now(UTC) + timedelta(hours=2)
    await db.flush()
    entries = (await client.get(catalog)).json()["bindings"]
    scoped = next(item for item in entries if item["project_id"] == str(project.id))
    assert scoped["active_run"]["id"] == str(active.id) and scoped["latest_result"]["id"] == str(
        end.id
    )
    assert scoped["can_start"]
    other_entry = next(item for item in entries if item["project_id"] == str(other.id))
    assert other_entry["active_run"] is None and other_entry["latest_result"] is None
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    assert (await client.get(url + "/" + str(active.id))).status_code == 404
    last = (await WorkflowRegistryService(db).list(ctx)).items[0].last_run
    assert last is not None and last.id not in (test.id, private_task.id, end.id, active.id)
    assert (await client.post(url + "/" + str(active.id) + "/cancel")).status_code == 404
    listing = (await client.get(url, params={"workflow_id": str(wf.id)})).json()
    assert str(active.id) not in {item["id"] for item in listing["items"]}
    entries = (await client.get(catalog)).json()["bindings"]
    assert len(entries) == 1 and entries[0]["project_id"] == str(other.id)
    assert entries[0]["unscoped_result"]["id"] == str(legacy.id)
    assert (await client.post(url, json=body)).status_code == 404
    db.add(
        ResourceGrant(
            organization_id=org.id,
            subject_user_id=reader.id,
            resource_type="project",
            resource_id=project.id,
            level="read",
        )
    )
    await db.flush()
    assert (await client.post(url, json=body)).status_code == 403
    # The visible project's most recent test still belongs in the design catalog.
    last = (await WorkflowRegistryService(db).list(ctx)).items[0].last_run
    assert last is not None and last.id == test.id and last.mode == "test"
    unlinked = await _project(db, org, owner, name="Unlinked", visibility="org")
    assert (
        await client.post(url, json={**body, "project_id": str(unlinked.id)})
    ).status_code == 404
    ctx = AuthContext(
        user_id=reader.id, organization_id=org.id, role=OrgRoleName.MEMBER, api_key_id=uuid4()
    )
    entries = (await client.get(catalog)).json()["bindings"]
    assert all(
        item["active_run"] is None
        and item["latest_result"] is None
        and item["unscoped_result"]["id"] == str(legacy.id)
        for item in entries
    )
    await db.delete(project)
    await db.flush()
    await db.refresh(active)
    assert active.project_id is None and active.for_app_task
    ctx = AuthContext(user_id=reader.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    assert (await client.get(url + "/" + str(active.id))).status_code == 404
    ctx = AuthContext(user_id=owner.id, organization_id=org.id, role=OrgRoleName.OWNER)
    assert (await client.get(url + "/" + str(active.id))).status_code == 200


async def test_retry_of_manual_project_run_requires_current_use_and_link(
    db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    owner, member = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    db.add(OrganizationMember(organization_id=org.id, user_id=member.id, role="member"))
    project = await _project(db, org, owner, name="Launch project", visibility="private")
    graph = _graph_manual().model_dump(mode="json")
    workflow = Workflow(
        organization_id=org.id,
        name="Continue",
        slug="continue",
        owner_user_id=owner.id,
        visibility="org",
        status="published",
        draft_graph=graph,
        live_trigger="trigger.manual",
    )
    db.add(workflow)
    await db.flush()
    version = await workflow_repo.create_version(
        db,
        workflow_id=workflow.id,
        organization_id=org.id,
        version=1,
        graph=graph,
        note=None,
        published_by_user_id=owner.id,
        budget_limit=None,
    )
    workflow.current_version_id = version.id
    link = ProjectResource(project_id=project.id, workflow_id=workflow.id)
    grant = ResourceGrant(
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="project",
        resource_id=project.id,
        level="use",
    )
    db.add_all([link, grant])
    await db.flush()
    ctx = AuthContext(user_id=member.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    service = WorkflowExecutionService(db)
    started = await service.start(ctx, workflow.id, project_id=project.id)
    original = await db.get(WorkflowRun, started.id)
    assert original is not None and original.app_task_id is None and original.for_app_task
    original.status = "failed"
    grant.level = "read"
    await db.flush()
    with pytest.raises(AuthorizationError):
        await service.retry(ctx, started.id)
    grant.level = "use"
    await db.delete(link)
    await db.flush()
    node = await flow_repo.create_flow(db, organization_id=org.id, project_id=project.id)
    await flow_repo.create_node(
        db,
        organization_id=org.id,
        flow_id=node.id,
        key="production",
        position=0,
        required_inputs=[],
    )
    monkeypatch.setenv(
        "AGENTICOS_MILESTONE_WORKFLOWS",
        json.dumps({f"{org.id}/{project.id}/production": str(workflow.id)}),
    )
    milestone = await ProjectFlowService(db).start_milestone_workflow(
        ctx, project.id, "production", MilestoneWorkflowStart(brief="Test handoff")
    )
    milestone_run = await db.get(WorkflowRun, milestone.id)
    assert (
        milestone_run is not None
        and milestone_run.for_app_task
        and milestone_run.project_id == project.id
    )
    milestone_run.status = "failed"
    await db.flush()
    milestone_retry = await service.retry(ctx, milestone.id)
    again = await db.get(WorkflowRun, milestone_retry.id)
    assert again is not None and again.retry_of_run_id == milestone.id
    again.status = "failed"
    await db.flush()
    assert (await service.retry(ctx, again.id)).retry_of_run_id == again.id
    with pytest.raises(NotFoundError):
        await service.retry(ctx, started.id)
    retries = (
        select(func.count())
        .select_from(WorkflowRun)
        .where(WorkflowRun.retry_of_run_id == started.id)
    )
    assert await db.scalar(retries) == 0
    db.add(ProjectResource(project_id=project.id, workflow_id=workflow.id))
    await db.flush()
    monkeypatch.setenv("AGENTICOS_MILESTONE_WORKFLOWS", "{}")
    with pytest.raises(NotFoundError):
        await service.retry(ctx, milestone.id)
    retried = await service.retry(ctx, started.id)
    retry = await db.get(WorkflowRun, retried.id)
    assert retry is not None and retry.project_id == project.id and retry.for_app_task
    assert retry.retry_of_run_id == started.id and retry.workflow_version_id == version.id
    await db.delete(project)
    await db.flush()
    await db.refresh(original)
    assert original.project_id is None and (await service.get(ctx, original.id)).id == started.id
    with pytest.raises(NotFoundError):
        await service.retry(ctx, started.id)
    assert await db.scalar(retries) == 1


async def test_independent_and_repeated_child_retry_uses_the_actual_root_project_binding(
    db: AsyncSession,
) -> None:
    owner, member = await _user(db), await _user(db)
    org = await _org(db, owner=owner)
    project = await _project(db, org, owner, name="Release", visibility="private")
    grant = ResourceGrant(
        organization_id=org.id,
        subject_user_id=member.id,
        resource_type="project",
        resource_id=project.id,
        level="use",
    )
    parent = await _workflow(db, org, owner_user_id=owner.id, visibility=Visibility.ORG)
    child = await _workflow(db, org, owner_user_id=owner.id, visibility=Visibility.ORG)
    parent_graph, call_node = _caller(child.id)
    parent_version = await workflow_repo.create_version(
        db,
        workflow_id=parent.id,
        organization_id=org.id,
        version=1,
        graph=parent_graph.model_dump(mode="json"),
        note=None,
        published_by_user_id=owner.id,
        budget_limit=None,
    )
    child_version = await workflow_repo.create_version(
        db,
        workflow_id=child.id,
        organization_id=org.id,
        version=1,
        graph=_callee().model_dump(mode="json"),
        note=None,
        published_by_user_id=owner.id,
        budget_limit=None,
    )
    parent.current_version_id, child.current_version_id = parent_version.id, child_version.id
    link = ProjectResource(project_id=project.id, workflow_id=parent.id)
    db.add_all([link, grant])
    await db.flush()
    ctx = AuthContext(user_id=member.id, organization_id=org.id, role=OrgRoleName.MEMBER)
    service = WorkflowExecutionService(db)
    root = await service.start(ctx, parent.id, project_id=project.id)
    step = await run_repo.create_node_run(
        db,
        organization_id=org.id,
        workflow_run_id=root.id,
        node_instance_id=call_node.id,
        scope_path=[],
    )
    called = await service.admit_call(
        ctx,
        child,
        child_version,
        run_input={"name": "Ada"},
        causation=Causation(
            root_run_id=root.id, causation_run_id=root.id, visited_trigger_ids=[], depth=1
        ),
        parent_node_run_id=step.id,
    )
    assert called.project_id == project.id and called.for_app_task and called.app_task_id is None
    called.status = "failed"
    await db.flush()
    first = await service.retry(ctx, called.id)
    again = await db.get(WorkflowRun, first.id)
    assert (
        again is not None and again.root_run_id == first.id and again.retry_of_run_id == called.id
    )
    again.status = "failed"
    grant.level = "read"
    await db.flush()
    with pytest.raises(AuthorizationError):
        await service.retry(ctx, again.id)
    grant.level = "use"
    await db.delete(link)
    child_link = ProjectResource(project_id=project.id, workflow_id=child.id)
    db.add(child_link)
    await db.flush()
    with pytest.raises(NotFoundError):
        await service.retry(ctx, called.id)
    with pytest.raises(NotFoundError):
        await service.retry(ctx, again.id)
    restored_link = ProjectResource(project_id=project.id, workflow_id=parent.id)
    db.add(restored_link)
    await db.flush()
    assert (await service.retry(ctx, again.id)).retry_of_run_id == again.id

    # A missing source, corrupt cycle or foreign tree cannot supply launch authority.
    again.retry_of_run_id = None
    await db.flush()
    with pytest.raises(NotFoundError):
        await service.retry(ctx, again.id)
    again.retry_of_run_id = again.id
    await db.flush()
    with pytest.raises(NotFoundError):
        await service.retry(ctx, again.id)
    foreign_org = await _org(db, owner=owner)
    foreign_workflow = await _workflow(db, foreign_org, owner_user_id=owner.id)
    foreign_root = await _run(db, foreign_org, foreign_workflow)
    again.root_run_id = foreign_root.id
    await db.flush()
    with pytest.raises(NotFoundError):
        await service.retry(ctx, again.id)

    # App-launched project work uses its own admission contract; a called workflow
    # is allowed without a catalog link. A different project's root proves nothing.
    app_origin = await _run(
        db,
        org,
        parent,
        mode="real",
        workflow_version_id=parent_version.id,
        draft_graph_snapshot=None,
        triggered_by="app",
        project_id=project.id,
        for_app_task=True,
    )
    other_project = await _project(db, org, owner, name="Other tree", visibility="org")
    await db.delete(child_link)
    await db.delete(restored_link)
    again.retry_of_run_id = called.id
    again.root_run_id = app_origin.id
    again.project_id = other_project.id
    await db.flush()
    with pytest.raises(NotFoundError):
        await service.retry(ctx, again.id)
    again.project_id = project.id
    await db.flush()
    assert (await service.retry(ctx, again.id)).retry_of_run_id == again.id
