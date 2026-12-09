"""Workbench handoffs keep project authority and verify every candidate byte."""

import hashlib
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, replace
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

import httpx
import pytest
from httpx import AsyncClient
from pydantic import JsonValue

from app.core.exceptions import NotFoundError
from app.core.permissions import AuthContext, Perm
from app.core.secret_kinds import ApiKeySecret
from app.services.workflow_execution import context
from app.workflows._registry import get
from app.workflows.contracts.io import FileRef
from app.workflows.contracts.results import Completed, Failed, Waiting
from app.workflows.nodes import workbench_nodes as nodes

pytestmark = pytest.mark.anyio


def test_prototype_versions_keep_old_output_and_expose_run_file() -> None:
    old = get("workbench.prototype", 1)
    current = get("workbench.prototype", 2)
    assert old.output_schema is nodes.Playable
    assert current.output_schema is nodes.PlayableWithFile
    assert current.retry_guarantee == "at_least_once"
    assert get("workbench.project", 1).output_schema is nodes.ProjectOutput


@dataclass
class Workbench:
    dispatch: context.DispatchContext
    projects: AsyncMock
    secrets: AsyncMock
    db: AsyncMock
    project_id: UUID


@pytest.fixture
def workbench(monkeypatch: pytest.MonkeyPatch) -> Iterator[Workbench]:
    org = uuid4()
    auth = AuthContext(user_id=uuid4(), organization_id=org, role="owner")
    dispatch = context.DispatchContext(
        organization_id=org,
        workflow_run_id=uuid4(),
        workflow_id=uuid4(),
        node_run_id=uuid4(),
        node_instance_id=uuid4(),
        attempt_no=1,
        auth=auth,
        resumed_agent_run_id=None,
    )
    db, projects, secrets = AsyncMock(), AsyncMock(), AsyncMock()
    project_id = uuid4()
    projects.get.return_value = SimpleNamespace(id=project_id, name="Arcade")
    projects.list_projects.return_value = SimpleNamespace(items=[], total=0)
    projects.create.return_value = SimpleNamespace(id=project_id)
    secrets.open_for_address.return_value = ApiKeySecret(api_key="test-workbench-key")
    monkeypatch.setenv("GAME_WB_ORG", str(org))
    monkeypatch.setenv("GAME_WB_ENDPOINT", "https://workbench.invalid/")
    monkeypatch.setenv("GAME_WB_SECRET", str(uuid4()))
    monkeypatch.setattr(nodes.context, "current", lambda: dispatch)

    @asynccontextmanager
    async def database() -> AsyncIterator[AsyncMock]:
        yield db

    with (
        patch.object(nodes, "get_worker_db_context", database),
        patch.object(nodes, "ProjectService", return_value=projects),
        patch.object(nodes, "OrganizationSecretService", return_value=secrets),
        patch.object(
            nodes.httpx, "AsyncClient", side_effect=AssertionError("Unexpected HTTP effect")
        ) as outbound,
    ):
        yield Workbench(dispatch, projects, secrets, db, project_id)
        outbound.assert_not_called()


def test_workbench_fixture_restores_the_real_dispatch_context() -> None:
    original = context.current
    changes = pytest.MonkeyPatch()
    fixture = workbench.__wrapped__(changes)
    try:
        rig = next(fixture)
        changes.setattr(nodes.context, "current", lambda: rig.dispatch)
        with pytest.raises(StopIteration):
            next(fixture)
        changes.undo()
        fresh = replace(rig.dispatch, node_run_id=uuid4())
        with context.dispatching_as(fresh):
            assert context.current() is fresh
    finally:
        fixture.close()
        changes.undo()
        nodes.context.current = original


@pytest.mark.security
@pytest.mark.parametrize("origin", ["public", "anonymous", "other-org"])
async def test_unadmitted_workbench_calls_cannot_start_effects(
    workbench: Workbench, monkeypatch: pytest.MonkeyPatch, origin: str
) -> None:
    if origin == "other-org":
        monkeypatch.setenv("GAME_WB_ORG", str(uuid4()))
    else:
        dispatch = workbench.dispatch
        if origin == "public":
            dispatch = replace(dispatch, public_origin=True)
        else:
            dispatch = replace(
                dispatch,
                auth=AuthContext(
                    user_id=None, organization_id=dispatch.organization_id, role="owner"
                ),
            )
        monkeypatch.setattr(nodes.context, "current", lambda: dispatch)
    assert isinstance(await nodes.project(None, nodes.ProjectInput(project="Arcade")), Failed)
    assert isinstance(await nodes.prototype(None, nodes.TaskInput(brief="build")), Failed)
    workbench.projects.get.assert_not_awaited()


async def test_project_inputs_are_required_before_lookup(workbench: Workbench) -> None:
    for inp in (None, nodes.TaskInput(brief="wrong type"), nodes.ProjectInput(project="  ")):
        assert isinstance(await nodes.project(None, inp), Failed)
    assert isinstance(await nodes.prototype(None, None), Failed)
    workbench.projects.get.assert_not_awaited()


@pytest.mark.security
async def test_project_id_is_resolved_with_use_permission(workbench: Workbench) -> None:
    result = await nodes.project(None, nodes.ProjectInput(project=str(workbench.project_id)))
    assert isinstance(result, Completed)
    assert result.output.project_id == workbench.project_id
    workbench.projects.get.assert_awaited_once_with(
        workbench.dispatch.auth, workbench.project_id, perm=Perm.PROJECTS_USE
    )


@pytest.mark.security
@pytest.mark.parametrize("by_id", [True, False], ids=["same-id", "same-name"])
async def test_bound_project_uses_its_authorized_identity(
    workbench: Workbench, monkeypatch: pytest.MonkeyPatch, by_id: bool
) -> None:
    dispatch = replace(workbench.dispatch, project_id=workbench.project_id)
    monkeypatch.setattr(nodes.context, "current", lambda: dispatch)
    target = workbench.project_id.hex.upper() if by_id else "  aRCADE  "

    result = await nodes.project(None, nodes.ProjectInput(project=target))

    assert isinstance(result, Completed)
    assert result.output.project_id == workbench.project_id
    assert result.output.name == "Arcade"
    workbench.projects.get.assert_awaited_once_with(
        dispatch.auth, workbench.project_id, perm=Perm.PROJECTS_USE
    )
    workbench.projects.list_projects.assert_not_awaited()
    workbench.projects.create.assert_not_awaited()
    workbench.db.execute.assert_not_awaited()


@pytest.mark.security
@pytest.mark.parametrize("by_id", [True, False], ids=["other-id", "new-name"])
async def test_bound_project_cannot_be_retargeted_or_create_another_project(
    workbench: Workbench, monkeypatch: pytest.MonkeyPatch, by_id: bool
) -> None:
    dispatch = replace(workbench.dispatch, project_id=workbench.project_id)
    monkeypatch.setattr(nodes.context, "current", lambda: dispatch)
    target = str(uuid4()) if by_id else "New arcade"

    result = await nodes.project(None, nodes.ProjectInput(project=target))

    assert isinstance(result, Failed)
    workbench.projects.get.assert_awaited_once_with(
        dispatch.auth, workbench.project_id, perm=Perm.PROJECTS_USE
    )
    workbench.projects.list_projects.assert_not_awaited()
    workbench.projects.create.assert_not_awaited()
    workbench.db.execute.assert_not_awaited()


@pytest.mark.parametrize("matches", [0, 1, 2])
async def test_project_names_require_an_unambiguous_match(
    workbench: Workbench, matches: int
) -> None:
    rows = [SimpleNamespace(id=workbench.project_id, name="ARCADE") for _ in range(matches)]
    rows.append(SimpleNamespace(id=uuid4(), name="Arcade extra"))
    workbench.projects.list_projects.side_effect = [
        SimpleNamespace(items=rows, total=len(rows) + 1),
        SimpleNamespace(items=[], total=len(rows) + 1),
    ]
    result = await nodes.project(None, nodes.ProjectInput(project=" Arcade "))
    if matches > 1:
        assert isinstance(result, Failed)
        workbench.projects.get.assert_not_awaited()
    else:
        assert isinstance(result, Completed)
        assert result.output.project_id == workbench.project_id
        assert workbench.projects.create.await_count == (matches == 0)
    assert workbench.projects.list_projects.await_args_list[1].kwargs["skip"] == len(rows)


@pytest.mark.security
async def test_project_creation_requires_edit_permission(workbench: Workbench) -> None:
    with patch.object(AuthContext, "has", return_value=False):
        result = await nodes.project(None, nodes.ProjectInput(project="New arcade"))
    assert isinstance(result, Failed)
    workbench.projects.create.assert_not_awaited()


@pytest.mark.security
async def test_hidden_project_lookup_is_a_nonretryable_failure(workbench: Workbench) -> None:
    workbench.projects.get.side_effect = NotFoundError(message="Project unavailable", details={})
    result = await nodes.project(None, nodes.ProjectInput(project=str(workbench.project_id)))
    assert isinstance(result, Failed)
    assert result.error.retryable is False
    assert result.error.message == "Project unavailable"


@pytest.mark.parametrize(
    "brief", ["no separator", "wrong header\nbrief", "项目 ID\N{FULLWIDTH COLON}invalid\nbrief"]
)
async def test_prototype_requires_the_bound_project_header(
    workbench: Workbench, brief: str
) -> None:
    assert isinstance(await nodes.prototype(None, nodes.TaskInput(brief=brief)), Failed)
    workbench.projects.get.assert_not_awaited()


@pytest.mark.security
async def test_prototype_checks_project_and_secret_before_dispatch(workbench: Workbench) -> None:
    brief = nodes.TaskInput(brief=f"项目 ID\N{FULLWIDTH COLON}{workbench.project_id}\nBuild arcade")
    workbench.projects.get.side_effect = NotFoundError(message="Project unavailable", details={})
    assert isinstance(await nodes.prototype(None, brief), Failed)
    workbench.secrets.open_for_address.assert_not_awaited()
    workbench.projects.get.side_effect = None
    workbench.secrets.open_for_address.return_value = object()
    assert isinstance(await nodes.prototype(None, brief), Failed)
    workbench.projects.add_file.assert_not_awaited()


@pytest.mark.security
@pytest.mark.parametrize("with_file", [False, True])
async def test_prototype_rejects_other_project_before_credential_or_network(
    workbench: Workbench, monkeypatch: pytest.MonkeyPatch, with_file: bool
) -> None:
    monkeypatch.setattr(
        nodes.context,
        "current",
        lambda: replace(workbench.dispatch, project_id=workbench.project_id),
    )
    other = uuid4()
    handler = nodes.prototype_with_file if with_file else nodes.prototype
    result = await handler(
        None, nodes.TaskInput(brief=f"项目 ID\N{FULLWIDTH COLON}{other}\nBuild arcade")
    )
    assert isinstance(result, Failed)
    workbench.projects.get.assert_not_awaited()
    workbench.secrets.open_for_address.assert_not_awaited()
    workbench.projects.add_file.assert_not_awaited()


@pytest.mark.parametrize(
    "scenario",
    [
        "complete",
        "create",
        "conflict",
        "idle",
        "no-status",
        "running",
        "failed",
        "job-failed",
        "cancelled",
        "bad-exit",
        "zero-exit",
        "none-exit",
        "wrong-flow",
        "wrong-intent",
        "wrong-task",
        "wrong-digest",
        "oversize",
        "bad-receipt",
        "http-error",
        "missing-task",
        "network-error",
    ],
)
@pytest.mark.parametrize("with_file", [False, True])
@pytest.mark.parametrize("brief", ["Build arcade", "制作双人原型"])
async def test_prototype_only_persists_verified_completed_candidates(
    workbench: Workbench, scenario: str, with_file: bool, brief: str
) -> None:
    digest = hashlib.sha256(brief.encode()).hexdigest()
    intent = f"agenticos-playable-v3:{digest}" if with_file else brief[:160]
    version = "v3" if with_file else "v2"
    slug = "agenticos-" + str(
        uuid5(NAMESPACE_URL, f"{workbench.project_id}:playable-{version}:{digest}")
    )
    candidate = b"<html>playable</html>" if scenario != "oversize" else b"x" * 2_000_001
    candidate_digest = hashlib.sha256(candidate).hexdigest()
    calls: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        assert request.url.host == "workbench.invalid"
        assert request.headers["Authorization"] == "Bearer test-workbench-key"
        if scenario == "network-error":
            raise httpx.ConnectError("offline", request=request)
        if request.method == "POST":
            if request.url.path == "/api/tasks":
                assert intent.encode() in request.content
                assert brief.encode() in request.content
            return httpx.Response(409 if scenario == "conflict" else 201, json={})
        if request.url.path.endswith("candidate.html"):
            return httpx.Response(200, content=candidate)
        if request.url.path.endswith("candidate.json"):
            return httpx.Response(
                200,
                json={
                    "task": "another-task" if scenario == "wrong-task" else slug,
                    "sha256": "invalid"
                    if scenario == "bad-receipt"
                    else ("0" * 64 if scenario == "wrong-digest" else candidate_digest),
                },
            )
        if scenario == "http-error":
            return httpx.Response(503)
        if scenario in {"create", "conflict"} and len(calls) == 1:
            return httpx.Response(404)
        job: dict[str, JsonValue] = {"state": "running"}
        status: str | None = "completed"
        if scenario in {"idle", "no-status"}:
            job, status = {}, "idle" if scenario == "idle" else None
        elif scenario in {"running", "failed"}:
            status = scenario
        elif scenario in {"job-failed", "cancelled"}:
            job = {"state": "failed" if scenario == "job-failed" else "cancelled"}
        elif scenario in {"bad-exit", "zero-exit", "none-exit"}:
            job = {
                "state": "finished",
                "returncode": {"bad-exit": 1, "zero-exit": 0, "none-exit": None}[scenario],
            }
        detail: dict[str, JsonValue] = {
            "task": {
                "workflow": "wrong" if scenario == "wrong-flow" else "agenticos-playable-prototype",
                "intent": "wrong" if scenario == "wrong-intent" else intent,
            },
            "status": {"status": status},
            "job": job,
        }
        if scenario == "missing-task":
            detail.pop("task")
        return httpx.Response(200, json=detail)

    def outbound(
        *, base_url: str, headers: dict[str, str], trust_env: bool, timeout: int
    ) -> AsyncClient:
        assert trust_env is False
        return AsyncClient(
            base_url=base_url,
            headers=headers,
            trust_env=trust_env,
            timeout=timeout,
            transport=httpx.MockTransport(respond),
        )

    file = FileRef(file_id=uuid4(), content_type="text/html", byte_size=len(candidate))
    with (
        patch.object(nodes.httpx, "AsyncClient", side_effect=outbound),
        patch.object(nodes.files, "save", new_callable=AsyncMock, return_value=file) as save_file,
    ):
        handler = nodes.prototype_with_file if with_file else nodes.prototype
        result = await handler(
            None,
            nodes.TaskInput(brief=f"项目 ID\N{FULLWIDTH COLON}{workbench.project_id}\n{brief}"),
        )
    if scenario in {"complete", "create", "conflict", "zero-exit", "none-exit"}:
        assert isinstance(result, Completed)
        assert result.output.sha256 == candidate_digest
        assert result.output.task == slug
        assert f"version={candidate_digest}" in result.output.url
        if with_file:
            assert result.output.url.startswith("/game-playtest?")
            assert result.output.file == file
            save_file.assert_awaited_once_with(
                candidate, content_type="text/html", filename="candidate.html"
            )
        else:
            assert result.output.url.startswith("/game-playtest.html?")
            save_file.assert_not_awaited()
        saved = workbench.projects.add_file.await_args_list
        assert len(saved) == 3
        assert saved[0].kwargs["data"] == candidate
        assert candidate_digest.encode() in saved[1].kwargs["data"]
        assert result.output.url.encode() in saved[2].kwargs["data"]
        if scenario in {"create", "conflict"}:
            assert [(request.method, request.url.path) for request in calls[:3]] == [
                ("GET", f"/api/tasks/{slug}"),
                ("POST", "/api/tasks"),
                ("GET", f"/api/tasks/{slug}"),
            ]
    elif scenario in {"idle", "no-status", "running"}:
        assert isinstance(result, Waiting)
        assert result.resume_token == str(workbench.dispatch.node_run_id)
        assert result.resume_at is not None
        assert sum(r.method == "POST" for r in calls) == (scenario != "running")
        workbench.projects.add_file.assert_not_awaited()
        save_file.assert_not_awaited()
    else:
        assert isinstance(result, Failed)
        workbench.projects.add_file.assert_not_awaited()
        save_file.assert_not_awaited()
