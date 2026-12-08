"""A handoff is admitted only from this caller's persisted execution history."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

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
