"""A handoff is admitted only from this caller's persisted execution history."""

from datetime import UTC, datetime
from decimal import Decimal
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app.db.models.workflow_run import NodeAttemptStatus
from app.repositories import project as project_repo
from app.repositories import workflow as workflow_repo
from app.repositories import workflow_run as run_repo
from app.services.workflow_execution.context import DispatchContext, dispatching_as
from app.workflows.contracts.results import Completed, Failed, NodeResult
from app.workflows.graph.model import NodeInstance, NodePosition, WorkflowGraph
from app.workflows.nodes.workflow_verify_handoff import HandoffConfig, HandoffInput
from app.workflows.nodes.workflow_verify_handoff import _handler as handoff
from tests.integration.workflow_run_support import SeededRun, seed_run

pytestmark = [pytest.mark.anyio, pytest.mark.security]


async def attach(parent: SeededRun, child: SeededRun) -> None:
    """Persist the same two call links that workflow.run writes at admission."""
    async with parent.factory.begin() as db:
        step = await run_repo.create_node_run(
            db,
            organization_id=parent.org.id,
            workflow_run_id=parent.run.id,
            node_instance_id=uuid4(),
            scope_path=[],
        )
        await run_repo.update_run(
            db,
            run=child.run,
            update_data={
                "causation_run_id": parent.run.id,
                "parent_node_run_id": step.id,
            },
        )


def scope(child: SeededRun, org_id: UUID) -> DispatchContext:
    return DispatchContext(
        organization_id=org_id,
        workflow_run_id=child.run.id,
        node_run_id=uuid4(),
        node_instance_id=uuid4(),
        attempt_no=1,
        auth=child.ctx,
        resumed_agent_run_id=None,
    )


def refused(result: NodeResult) -> None:
    assert isinstance(result, Failed)
    assert result.error.code == "WORKFLOW_HANDOFF_UNVERIFIED"
    assert not result.error.bypassable


async def test_handoff_verifies_caller_sibling_packet_and_tenant(
    engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
    parent = await seed_run(engine, graph, run_input={"a": True})
    member = parent.principal, parent.org
    child = await seed_run(engine, graph, member=member)
    previous = await seed_run(engine, graph, member=member)
    duplicate = await seed_run(engine, graph, member=member)
    other_parent = await seed_run(engine, graph, member=member)
    async with parent.factory.begin() as db:
        version = await workflow_repo.create_version(
            db,
            workflow_id=previous.run.workflow_id,
            organization_id=parent.org.id,
            version=1,
            graph=graph.model_dump(mode="json"),
            note=None,
            published_by_user_id=parent.principal.id,
            budget_limit=None,
        )
        await run_repo.update_run(
            db,
            run=previous.run,
            update_data={"workflow_version_id": version.id, "draft_graph_snapshot": None},
        )
    monkeypatch.setattr(handoff, "get_worker_db_context", parent.factory)
    initial = HandoffConfig(caller_workflow_id=parent.run.workflow_id)
    chained = HandoffConfig(
        caller_workflow_id=parent.run.workflow_id, predecessor_workflow_id=previous.run.workflow_id
    )
    first = HandoffInput(packet={"a": True})
    second = HandoffInput(packet={"version": "V2", "notes": ["已通过"]})
    with dispatching_as(scope(child, parent.org.id)):
        refused(await handoff.handle(None, first))
        refused(await handoff.handle(initial, None))
        refused(await handoff.handle(initial, first))
        await attach(parent, child)
        result = await handoff.handle(initial, first)
        assert isinstance(result, Completed)
        assert result.output.model_dump() == {
            "packet": first.packet,
            "parent_run_id": parent.run.id,
            "parent_workflow_version_id": None,
            "predecessor_run_id": None,
            "predecessor_workflow_version_id": None,
        }
        refused(await handoff.handle(initial, HandoffInput(packet={"a": 1})))
        refused(await handoff.handle(HandoffConfig(caller_workflow_id=uuid4()), first))
        refused(await handoff.handle(chained, second))
        await attach(parent, previous)
        refused(await handoff.handle(chained, second))
        async with parent.factory.begin() as db:
            await run_repo.update_run(db, run=previous.run, update_data={"status": "succeeded"})
        refused(await handoff.handle(chained, second))
        for output in (
            {"structured": {}},
            {"structured": {"packet": first.packet}},
            {"structured": {"packet": second.packet}},
        ):
            async with parent.factory.begin() as db:
                await run_repo.update_run(db, run=previous.run, update_data={"output": output})
            result = await handoff.handle(chained, second)
            if output["structured"].get("packet") == second.packet:
                assert isinstance(result, Completed)
                assert result.output.predecessor_run_id == previous.run.id
                assert result.output.predecessor_workflow_version_id == version.id
            else:
                refused(result)
        await attach(other_parent, duplicate)
        async with parent.factory.begin() as db:
            await run_repo.update_run(
                db,
                run=duplicate.run,
                update_data={
                    "workflow_id": previous.run.workflow_id,
                    "status": "succeeded",
                    "output": {"structured": {"packet": second.packet}},
                },
            )
        assert isinstance(await handoff.handle(chained, second), Completed)
        await attach(parent, duplicate)
        refused(await handoff.handle(chained, second))
    with dispatching_as(scope(child, uuid4())):
        refused(await handoff.handle(initial, first))


async def test_retry_handoff_requires_exact_reused_predecessor_receipt(
    engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    entry = NodeInstance(
        id=uuid4(),
        definition_id="core.input",
        definition_version=1,
        config={},
        layout=NodePosition(x=0, y=0),
    )
    graph = WorkflowGraph(entry_node_id=entry.id, nodes=(entry,))
    original = await seed_run(engine, graph)
    member = original.principal, original.org
    previous = await seed_run(engine, graph, member=member)
    retry = await seed_run(engine, graph, member=member)
    child = await seed_run(engine, graph, member=member)
    intermediate = await seed_run(engine, graph, member=member)
    await attach(original, previous)
    await attach(retry, child)
    lookup = {
        "organization_id": original.org.id,
        "parent_id": retry.run.id,
        "workflow_id": previous.run.workflow_id,
    }
    packet = {"stage": "02", "approved": True}
    async with original.factory.begin() as db:
        other_project = await project_repo.create(
            db,
            organization_id=original.org.id,
            owner_user_id=original.principal.id,
            name="Other project",
            description="",
            instructions="",
            default_agent_id=None,
            backend="state",
            visibility="private",
        )
        old_step = await run_repo.get_node_run_by_id(db, previous.run.parent_node_run_id)
        assert old_step is not None
        await run_repo.update_run(
            db,
            run=previous.run,
            update_data={
                "status": "succeeded",
                "output": {"structured": {"packet": packet}},
            },
        )
        await run_repo.update_run(
            db,
            run=retry.run,
            update_data={
                "workflow_id": original.run.workflow_id,
                "retry_of_run_id": intermediate.run.id,
            },
        )
        await run_repo.update_run(
            db,
            run=intermediate.run,
            update_data={
                "workflow_id": original.run.workflow_id,
                "retry_of_run_id": original.run.id,
            },
        )
        assert await run_repo.handoff_reused_predecessor(db, **lookup) is None
        reused = await run_repo.create_node_run(
            db,
            organization_id=original.org.id,
            workflow_run_id=retry.run.id,
            node_instance_id=old_step.node_instance_id,
            scope_path=old_step.scope_path,
        )
        await run_repo.update_node_run(db, node_run=reused, update_data={"status": "succeeded"})
        attempt = await run_repo.create_attempt(
            db,
            organization_id=original.org.id,
            node_run_id=reused.id,
            attempt_no=1,
            idempotency_key="reused",
            retry_guarantee=None,
            started_at=datetime.now(UTC),
            receipt_only=True,
        )
        await run_repo.settle_attempt(
            db,
            attempt=attempt,
            status=NodeAttemptStatus.COMPLETED.value,
            result={
                "output": {
                    "run_id": str(previous.run.id),
                    "status": "succeeded",
                    "output": previous.run.output,
                }
            },
            cost=Decimal(0),
            cost_is_partial=False,
            ended_at=datetime.now(UTC),
        )
    async with original.factory.begin() as db:
        # A producer queried outside its recorded organization cannot lend evidence.
        unavailable = {**lookup, "organization_id": uuid4()}
        assert await run_repo.handoff_predecessor(db, **unavailable) == (None, False)
        assert await run_repo.handoff_reused_predecessor(db, **unavailable) is None
        # A step deleted while the read is in progress cannot prove reuse.
        with monkeypatch.context() as race:
            race.setattr(run_repo, "get_node_run_by_id", AsyncMock(return_value=None))
            assert await run_repo.handoff_reused_predecessor(db, **lookup) is None

    monkeypatch.setattr(handoff, "get_worker_db_context", original.factory)
    config = HandoffConfig(
        caller_workflow_id=original.run.workflow_id,
        predecessor_workflow_id=previous.run.workflow_id,
    )
    with dispatching_as(scope(child, original.org.id)):
        result = await handoff.handle(config, HandoffInput(packet=packet))
        assert isinstance(result, Completed)
        assert result.output.predecessor_run_id == previous.run.id
        refused(await handoff.handle(config, HandoffInput(packet={"stage": "forged"})))
        async with original.factory.begin() as db:
            receipt = await run_repo.get_latest_attempt(db, node_run_id=reused.id)
            assert receipt is not None
            receipt.result = {
                "output": {
                    "run_id": str(uuid4()),
                    "status": "succeeded",
                    "output": previous.run.output,
                }
            }
            await db.flush()
        refused(await handoff.handle(config, HandoffInput(packet=packet)))
        async with original.factory.begin() as db:
            receipt = await run_repo.get_latest_attempt(db, node_run_id=reused.id)
            assert receipt is not None
            receipt.result = {
                "output": {
                    "run_id": str(previous.run.id),
                    "status": "succeeded",
                    "output": previous.run.output,
                }
            }
            await db.flush()
            await run_repo.update_run(
                db, run=intermediate.run, update_data={"project_id": other_project.id}
            )
        refused(await handoff.handle(config, HandoffInput(packet=packet)))
        async with original.factory.begin() as db:
            await run_repo.update_run(db, run=intermediate.run, update_data={"project_id": None})
            await run_repo.update_run(db, run=retry.run, update_data={"mode": "real"})
            receipt = await run_repo.get_latest_attempt(db, node_run_id=reused.id)
            assert receipt is not None
            receipt.receipt_only = False
            await db.flush()
        # The old child completed while its parent step was still waiting;
        # workflow.run obtained that child through native _previous_call on retry.
        assert isinstance(await handoff.handle(config, HandoffInput(packet=packet)), Completed)
        direct1 = await seed_run(engine, graph, member=member)
        direct2 = await seed_run(engine, graph, member=member)
        await attach(retry, direct1)
        await attach(retry, direct2)
        async with original.factory.begin() as db:
            for direct in (direct1, direct2):
                await run_repo.update_run(
                    db,
                    run=direct.run,
                    update_data={
                        "workflow_id": previous.run.workflow_id,
                        "status": "succeeded",
                        "output": {"structured": {"packet": packet}},
                    },
                )
        refused(await handoff.handle(config, HandoffInput(packet=packet)))
        await attach(original, direct2)
        async with original.factory.begin() as db:
            # The latest retry does not disambiguate two successful prior sources.
            assert await run_repo.handoff_reused_predecessor(db, **lookup) is None
