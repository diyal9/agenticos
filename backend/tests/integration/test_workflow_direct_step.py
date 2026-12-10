"""Direct-input step tests use the usual admitted run and dispatch exactly its target."""

from dataclasses import replace
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.exceptions import NotFoundError
from app.core.permissions import AuthContext
from app.db.models.workflow_run import WorkflowRun, WorkflowRunMode
from app.schemas.workflow_run import WorkflowRunStart, WorkflowStepTest
from app.services.workflow_execution.direct_step import direct_step_graph
from app.services.workflow_execution.exceptions import WorkflowRunInputInvalidError
from app.services.workflow_execution.facade import WorkflowExecutionService
from app.workflows.contracts.io import Binding, LiteralValue
from app.workflows.graph.errors import StepNotTestableError
from app.workflows.graph.model import WorkflowGraph
from tests.integration.test_workflow_pinned_data import _bind, _edge, _node
from tests.integration.workflow_run_support import drive, node_statuses, seed_member, seed_run

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize("step", [{"input": None}, {"input": {}, "outputs": {}}])
def test_direct_and_upstream_input_sources_are_exclusive(step):
    with pytest.raises(ValidationError):
        WorkflowStepTest(node_id=uuid4(), **step)


def test_direct_step_has_no_trigger_parameters():
    arguments = {"workflow_id": uuid4(), "step": {"node_id": uuid4(), "input": {}}}
    for extra in (
        {"mode": "real"},
        {"mode": "test", "input": {"x": 1}},
        {"mode": "test", "entry_node_id": uuid4()},
    ):
        with pytest.raises(ValidationError):
            WorkflowRunStart.model_validate(arguments | extra)


def test_dynamic_configuration_is_refused_static_configuration_is_retained():
    entry = _node("core.input")
    target = _node("code.python.simple", {"code": "0"})
    config = _bind(target, "code", entry, "payload", "code")
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry, target), bindings=(config,))
    with pytest.raises(StepNotTestableError) as exc:
        direct_step_graph(graph, target.id, {})
    assert exc.value.details["reason"] == "dynamic_config"
    constant = config.model_copy(update={"source": LiteralValue(value="42")})
    compiled = direct_step_graph(graph.model_copy(update={"bindings": (constant,)}), target.id, {})
    assert compiled.bindings == (constant,)


def test_direct_input_is_validated_before_dispatch_and_reports_the_target_field():
    target = _node("ai.prompt")
    graph = WorkflowGraph(entry_node_id=target.id, nodes=(target,))
    with pytest.raises(WorkflowRunInputInvalidError) as exc:
        direct_step_graph(graph, target.id, {"unknown": "sensitive sample"})
    assert [p["field"] for p in exc.value.details["fields"]] == [
        "step.input.prompt",
        "step.input.unknown",
    ]
    assert "sensitive sample" not in str(exc.value.details)
    compiled = direct_step_graph(graph, target.id, {"prompt": "Review the feedback"})
    assert compiled.bindings[0].source == LiteralValue(value="Review the feedback")


def test_an_unknown_disabled_or_unsupported_step_is_refused():
    for target in (
        _node("code.python.simple", disabled=True),
        _node("trigger.chat"),
        _node("control.if"),
    ):
        graph = WorkflowGraph(entry_node_id=target.id, nodes=(target,))
        for candidate in (uuid4(), target.id):
            with pytest.raises(StepNotTestableError):
                direct_step_graph(graph, candidate, {})


@pytest.mark.parametrize("empty", [True, False])
async def test_the_admitted_run_executes_only_the_target_on_the_supplied_input(
    engine: AsyncEngine, empty: bool
):
    entry = _node("trigger.manual")
    before = _node("code.python.simple", {"code": "1 / 0"})
    target = _node(
        "code.python.simple",
        {"code": "args.get('notes', 'empty')"},
        pinned_output={"result": "fake"},
    )
    after = _node("core.output")
    graph = WorkflowGraph(
        entry_node_id=entry.id,
        nodes=(entry, before, target, after),
        edges=(_edge(entry, before), _edge(before, target), _edge(target, after)),
        bindings=(_bind(target, "args/notes", before, "result"),),
    )
    sample = {} if empty else {"args": {"notes": "user supplied"}}
    seeded = await seed_run(engine, graph)
    async with seeded.factory.begin() as db:
        response = await WorkflowExecutionService(db).start(
            seeded.ctx,
            seeded.run.workflow_id,
            mode=WorkflowRunMode.TEST,
            step=WorkflowStepTest(node_id=target.id, input=sample),
        )
        row = await db.get(WorkflowRun, response.id)
        assert row is not None and row.tested_step_node_id == target.id
        assert row.draft_graph_snapshot is not None
        frozen = WorkflowGraph.model_validate(row.draft_graph_snapshot)
        assert [n.id for n in frozen.nodes] == [target.id] and not frozen.edges
        assert frozen.nodes[0].pinned_output is None
    running = replace(seeded, run=row, graph=frozen)
    assert (await drive(running)).status == "succeeded"
    assert await node_statuses(running) == {target.id: "succeeded"}
    async with seeded.factory() as db:
        nodes = await WorkflowExecutionService(db).node_runs(
            seeded.ctx, response.id, skip=0, limit=10
        )
    assert len(nodes.items) == 1 and nodes.items[0].output == {
        "result": "empty" if empty else "user supplied",
        "stdout": "",
    }


@pytest.mark.security
async def test_a_direct_test_cannot_run_in_another_tenant_or_without_workflow_edit(
    engine: AsyncEngine,
):
    entry = _node("trigger.manual")
    target = _node("core.output")
    graph = WorkflowGraph(
        entry_node_id=entry.id, nodes=(entry, target), edges=(_edge(entry, target),)
    )
    seeded = await seed_run(engine, graph)
    async with seeded.factory.begin() as db:
        stranger, other_org = await seed_member(db)
        for ctx in (
            AuthContext(organization_id=other_org.id, user_id=stranger.id, role="owner"),
            AuthContext(organization_id=seeded.org.id, user_id=stranger.id, role="member"),
        ):
            with pytest.raises(NotFoundError):
                await WorkflowExecutionService(db).start(
                    ctx,
                    seeded.run.workflow_id,
                    mode=WorkflowRunMode.TEST,
                    step=WorkflowStepTest(node_id=target.id, input={}),
                )
        assert (
            await db.scalar(
                select(func.count())
                .select_from(WorkflowRun)
                .where(WorkflowRun.workflow_id == seeded.run.workflow_id)
            )
            == 1
        )


async def test_a_target_failure_stops_the_direct_run_even_with_an_authored_error_route(
    engine: AsyncEngine,
):
    entry = _node("trigger.manual")
    target = _node("code.python.simple", {"code": "1 / 0"}, policy={"on_error": "route"})
    normal, handled = _node("core.output"), _node("core.output")
    graph = WorkflowGraph(
        entry_node_id=entry.id,
        nodes=(entry, target, normal, handled),
        edges=(_edge(entry, target), _edge(target, normal), _edge(target, handled, port="error")),
    )
    seeded = await seed_run(engine, graph)
    async with seeded.factory.begin() as db:
        response = await WorkflowExecutionService(db).start(
            seeded.ctx,
            seeded.run.workflow_id,
            mode=WorkflowRunMode.TEST,
            step=WorkflowStepTest(node_id=target.id, input={}),
        )
        row = await db.get(WorkflowRun, response.id)
        assert row and row.draft_graph_snapshot
        snapshot = WorkflowGraph.model_validate(row.draft_graph_snapshot)
    running = replace(seeded, run=row, graph=snapshot)
    finished = await drive(running)
    assert finished.status == "failed" and finished.error["code"] == "PYTHON_ERROR"
    assert await node_statuses(running) == {target.id: "failed"}


@pytest.mark.security
async def test_debug_permission_includes_the_per_workflow_run_grant(engine: AsyncEngine):
    from app.core.permissions import Perm
    from app.db.models.organization import OrganizationMember
    from app.db.models.resource_grant import ResourceGrant
    from app.services.workflow_registry import WorkflowRegistryService

    output = _node("core.output")
    graph = WorkflowGraph(entry_node_id=output.id, nodes=(output,))
    seeded = await seed_run(engine, graph)
    async with seeded.factory.begin() as db:
        svc = WorkflowRegistryService(db)
        assert (await svc.get(seeded.ctx, seeded.run.workflow_id)).can_debug
        with pytest.raises(WorkflowRunInputInvalidError):
            await WorkflowExecutionService(db).start(
                seeded.ctx,
                seeded.run.workflow_id,
                mode=WorkflowRunMode.TEST,
                step=WorkflowStepTest(node_id=output.id, input={}),
                run_input={"ignored": "should be refused"},
            )
        edit_only = replace(
            seeded.ctx, key_scopes=frozenset({Perm.WORKFLOWS_VIEW, Perm.WORKFLOWS_EDIT})
        )
        detail = await svc.get(edit_only, seeded.run.workflow_id)
        assert detail.can_edit and not detail.can_debug
        run_only = replace(
            seeded.ctx, key_scopes=frozenset({Perm.WORKFLOWS_VIEW, Perm.WORKFLOWS_RUN})
        )
        read = await svc.get(run_only, seeded.run.workflow_id)
        assert not read.can_edit and not read.can_debug
        for ctx in (edit_only, run_only):
            with pytest.raises(NotFoundError):
                await WorkflowExecutionService(db).start(
                    ctx,
                    seeded.run.workflow_id,
                    mode=WorkflowRunMode.TEST,
                    step=WorkflowStepTest(node_id=output.id, input={}),
                )

        collaborator, _ = await seed_member(db)
        granted = AuthContext(organization_id=seeded.org.id, user_id=collaborator.id, role="member")
        db.add(
            OrganizationMember(
                id=uuid4(), organization_id=seeded.org.id, user_id=collaborator.id, role="member"
            )
        )
        grant = ResourceGrant(
            organization_id=seeded.org.id,
            subject_user_id=collaborator.id,
            resource_type="workflow",
            resource_id=seeded.run.workflow_id,
            level="use",
        )
        db.add(grant)
        await db.flush()
        assert not (await svc.get(granted, seeded.run.workflow_id)).can_debug
        with pytest.raises(NotFoundError):
            await WorkflowExecutionService(db).start(
                granted,
                seeded.run.workflow_id,
                mode=WorkflowRunMode.TEST,
                step=WorkflowStepTest(node_id=output.id, input={}),
            )
        grant.level = "edit"
        await db.flush()
        assert (await svc.get(granted, seeded.run.workflow_id)).can_debug


@pytest.mark.security
async def test_a_direct_model_run_obeys_its_budget_before_a_provider_request(engine: AsyncEngine):
    """An exhausted cap between admission and dispatch must stop this target too."""
    from decimal import Decimal

    from app.db.models.credential import ModelProfile
    from app.db.models.workflow import Workflow
    from tests.integration.workflow_run_support import seed_agent

    entry = _node("trigger.manual")
    seeded = await seed_run(engine, WorkflowGraph(entry_node_id=entry.id, nodes=(entry,)))
    await seed_agent(seeded.factory, seeded.principal, seeded.org)
    async with seeded.factory.begin() as db:
        profile_id = await db.scalar(
            select(ModelProfile.id).where(ModelProfile.organization_id == seeded.org.id)
        )
        assert profile_id
        model = _node("ai.prompt", {"model_profile_id": str(profile_id), "max_cost_usd": 0.01})
        graph = WorkflowGraph(
            entry_node_id=entry.id,
            nodes=(entry, model),
            edges=(_edge(entry, model),),
            bindings=(
                Binding(
                    target_node_id=model.id,
                    target_field="prompt",
                    source=LiteralValue(value="original"),
                ),
            ),
        )
        workflow = await db.get(Workflow, seeded.run.workflow_id)
        assert workflow
        workflow.draft_graph = graph.model_dump(mode="json")
        await db.flush()
        started = await WorkflowExecutionService(db).start(
            seeded.ctx,
            workflow.id,
            mode=WorkflowRunMode.TEST,
            step=WorkflowStepTest(node_id=model.id, input={"prompt": "sample"}),
        )
        row = await db.get(WorkflowRun, started.id)
        assert row and row.draft_graph_snapshot
        snapshot = WorkflowGraph.model_validate(row.draft_graph_snapshot)
        assert snapshot.nodes[0].config["max_cost_usd"] == 0.01
        row.budget_limit = Decimal("1")
        row.spent_cost = Decimal("1")
    actual = replace(seeded, run=row, graph=snapshot)
    terminal = await drive(actual)
    assert terminal.status == "budget_exceeded" and terminal.error["code"] == "BUDGET_EXCEEDED"
    async with seeded.factory() as db:
        steps = await WorkflowExecutionService(db).node_runs(
            seeded.ctx, started.id, skip=0, limit=10
        )
    assert [step.node_instance_id for step in steps.items] == [model.id]
    assert steps.items[0].attempts == 0


def test_a_supported_step_inside_a_loop_cannot_be_run_without_its_iteration():
    from app.workflows.graph.model import ScopeBoundary

    loop = _node("control.foreach")
    inside = _node("code.python.simple", {"code": "1"}, scope_id=loop.id)
    scope = ScopeBoundary(
        scope_node_id=loop.id,
        body_node_ids=frozenset({inside.id}),
        exit_node_id=loop.id,
        exit_port="done",
    )
    graph = WorkflowGraph(entry_node_id=loop.id, nodes=(loop, inside), scopes=(scope,))
    with pytest.raises(StepNotTestableError) as exc:
        direct_step_graph(graph, inside.id, {})
    assert exc.value.details["reason"] == "direct_input_unsupported"


def test_direct_and_legacy_step_request_shapes_are_accepted() -> None:
    workflow_id, step_id = uuid4(), uuid4()
    base = {"workflow_id": workflow_id, "mode": "test"}
    assert WorkflowRunStart.model_validate(base).step is None
    direct = WorkflowRunStart.model_validate(base | {"step": {"node_id": step_id, "input": {}}})
    assert direct.step is not None and direct.step.input == {}
    upstream_outputs = {uuid4(): {"message": "known"}}
    for upstream in ({}, upstream_outputs):
        legacy = WorkflowRunStart.model_validate(
            base | {"step": {"node_id": step_id, "outputs": upstream}}
        )
        assert (
            legacy.step is not None
            and legacy.step.input is None
            and legacy.step.outputs == upstream
        )


async def test_service_refuses_each_incompatible_direct_step_argument_before_admission(
    engine: AsyncEngine,
) -> None:
    """Other service callers do not go through the HTTP request model."""
    from app.db.models.workflow import Workflow
    from app.schemas.workflow import WorkflowPublish
    from app.services.workflow_execution.staged_files import StagedFile, Upload
    from app.services.workflow_registry import WorkflowRegistryService

    entry = _node("trigger.manual")
    target = _node("core.output")
    graph = WorkflowGraph(
        entry_node_id=entry.id, nodes=(entry, target), edges=(_edge(entry, target),)
    )
    seeded = await seed_run(engine, graph)
    async with seeded.factory.begin() as db:
        workflow = await db.get(Workflow, seeded.run.workflow_id)
        assert workflow is not None
        await WorkflowRegistryService(db).publish(
            seeded.ctx, workflow.id, WorkflowPublish(expected_revision=workflow.draft_revision)
        )
        service = WorkflowExecutionService(db)
        sample = WorkflowStepTest(node_id=target.id, input={})
        upload = Upload(field="notes", filename="test.txt", data=b"x")
        staged = StagedFile(
            file_id=uuid4(),
            source_path="test.txt",
            content_type="text/plain",
            byte_size=1,
            filename="test.txt",
        )
        expected_count = (
            select(func.count())
            .select_from(WorkflowRun)
            .where(WorkflowRun.workflow_id == workflow.id)
        )
        before = await db.scalar(expected_count)
        for mode, payload, entry_id, uploads, staged_files in (
            (WorkflowRunMode.REAL, {}, None, (), ()),
            (WorkflowRunMode.TEST, {"note": "trigger payload"}, None, (), ()),
            (WorkflowRunMode.TEST, {}, entry.id, (), ()),
            (WorkflowRunMode.TEST, {}, None, (upload,), ()),
            (WorkflowRunMode.TEST, {}, None, (), (staged,)),
        ):
            with pytest.raises(WorkflowRunInputInvalidError) as error:
                await service.start(
                    seeded.ctx,
                    workflow.id,
                    mode=mode,
                    step=sample,
                    run_input=payload,
                    entry_node_id=entry_id,
                    uploads=uploads,
                    staged_files=staged_files,
                )
            assert error.value.status_code == 422
            assert error.value.details["problems"][0]["type"] == "invalid_step_input"
            assert error.value.details["fields"][0]["field"] == "step.input"
        assert await db.scalar(expected_count) == before
