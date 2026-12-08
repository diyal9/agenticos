"""A rejected candidate stays pinned to its project, browser run and evidence files."""

import hashlib
import json
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from dataclasses import replace
from typing import NamedTuple
from unittest.mock import AsyncMock
from uuid import NAMESPACE_URL, uuid4, uuid5

import httpx
import pytest
from pydantic import JsonValue

from app.core.exceptions import NotFoundError
from app.core.permissions import AuthContext, Perm
from app.core.secret_kinds import ApiKeySecret
from app.services.workflow_execution.context import DispatchContext, dispatching_as
from app.workflows.contracts.results import Completed, Failed, Waiting
from app.workflows.nodes import candidate_rework as nodes

pytestmark = pytest.mark.anyio


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class Candidate(NamedTuple):
    run: DispatchContext
    plan: nodes.Plan
    service: AsyncMock
    secret: AsyncMock


@pytest.fixture
def candidate(monkeypatch: pytest.MonkeyPatch) -> Iterator[Candidate]:
    org = uuid4()
    project = uuid4()
    auth = AuthContext(user_id=uuid4(), organization_id=org, role="owner")
    run = DispatchContext(org, uuid4(), uuid4(), uuid4(), 1, auth, None)
    service = AsyncMock()
    secret = AsyncMock()
    secret.open_for_address.return_value = ApiKeySecret(api_key="test-token")
    monkeypatch.setenv("GAME_WB_ORG", str(org))
    monkeypatch.setenv("GAME_WB_SECRET", str(uuid4()))
    monkeypatch.setenv("GAME_WB_ENDPOINT", "http://workbench.test")
    monkeypatch.setattr(nodes, "ProjectService", lambda db: service)
    monkeypatch.setattr(nodes, "OrganizationSecretService", lambda db: secret)

    @asynccontextmanager
    async def db() -> AsyncIterator[object]:
        yield object()

    monkeypatch.setattr(nodes, "get_worker_db_context", db)
    plan = nodes.Plan(
        project_id=project, candidate_sha256=digest(b"old"), expectations={"win": "yes"}
    )
    with dispatching_as(run):
        yield Candidate(run, plan, service, secret)


def returned(
    plan: nodes.Plan,
    *,
    reason: str | None = None,
    decision: str = "rejected",
    receipt: str | None = None,
) -> nodes.ReturnInput:
    return nodes.ReturnInput(
        receipt=receipt if receipt is not None else "QA_EVIDENCE_JSON " + plan.model_dump_json(),
        decision=decision,
        reason=reason,
        implementation="fix one case",
        signed="signed setup",
    )


@pytest.mark.security
@pytest.mark.parametrize("denied", ["public", "anonymous", "another_org"])
async def test_candidate_nodes_require_an_admitted_member(
    candidate: Candidate, denied: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    run, plan, service, _ = candidate
    if denied == "public":
        run = replace(run, public_origin=True)
    elif denied == "anonymous":
        run = replace(
            run, auth=AuthContext(user_id=None, organization_id=run.organization_id, role="member")
        )
    else:
        monkeypatch.setenv("GAME_WB_ORG", str(uuid4()))
    with dispatching_as(run):
        for handler, inp in [
            (nodes.prepare, returned(plan)),
            (nodes.retest, None),
            (nodes.evidence, None),
        ]:
            assert isinstance(await handler(None, inp), Failed)
    service.get.assert_not_awaited()


async def test_wrong_input_or_accepted_candidate_cannot_start_rework(candidate: Candidate) -> None:
    _, plan, service, _ = candidate
    for handler in [nodes.prepare, nodes.retest, nodes.evidence]:
        assert isinstance(await handler(None, None), Failed)
    assert isinstance(await nodes.prepare(None, returned(plan, decision="approved")), Failed)
    service.get.assert_not_awaited()


@pytest.mark.parametrize("suite", ["rolling-hoop-v1.3", "browser-dom-v1", "explicit"])
async def test_prepare_embeds_exact_project_baseline_and_suite(
    candidate: Candidate, suite: str
) -> None:
    run, plan, service, _ = candidate
    if suite == "rolling-hoop-v1.3":
        plan.expectations = dict.fromkeys(
            ["over_exact", "circle_edge_equal", "real_finish", "reset_runtime"], "pass"
        )
    elif suite == "browser-dom-v1":
        plan.browser_cases = [{"selector": "#win", "text": "yes"}]
    else:
        plan.suite = "browser-dom-v1"
    service.file_bytes.return_value = b"old"
    result = await nodes.prepare(
        None, returned(plan, reason="restore finish" if suite == "explicit" else None)
    )
    assert isinstance(result, Completed)
    assert result.output.contract.suite == (plan.suite or suite)
    assert str(run.workflow_run_id) in result.output.brief
    assert result.output.brief.endswith("old")
    service.get.assert_awaited_once_with(run.auth, plan.project_id, perm=Perm.PROJECTS_USE)


@pytest.mark.parametrize(
    "fault", ["unsupported", "bad_receipt", "wrong_bytes", "large", "binary", "hidden"]
)
async def test_invalid_rework_source_is_a_typed_failure(candidate: Candidate, fault: str) -> None:
    _, plan, service, _ = candidate
    data = {"large": b"a" * 100001, "binary": b"\xff"}.get(fault, b"old")
    plan.candidate_sha256 = digest(data)
    if fault != "unsupported":
        plan.suite = "browser-dom-v1"
    service.file_bytes.return_value = b"other" if fault == "wrong_bytes" else data
    if fault == "hidden":
        service.get.side_effect = NotFoundError(message="Hidden", details={})
    inp = returned(plan, receipt="broken") if fault == "bad_receipt" else returned(plan)
    result = await nodes.prepare(None, inp)
    assert isinstance(result, Failed)
    assert result.error.code == ("NOT_FOUND" if fault == "hidden" else "CANDIDATE_REWORK")


def evidence_receipt(plan: nodes.Plan) -> tuple[dict[str, JsonValue], dict[str, JsonValue]]:
    sha = plan.candidate_sha256
    plan.expectations = {"win": "yes", "reset": "ready"}
    records = [
        {"id": key, "actual": value, "raw": {"frame": 5}}
        for key, value in plan.expectations.items()
    ]
    trace = {
        "project_id": str(plan.project_id),
        "sha256": sha,
        "served_sha256": sha,
        "errors": [],
        "cases": records,
    }
    receipt = plan.model_dump(mode="json") | {
        "served_sha256": sha,
        "artifact_sha256": sha,
        "role": "tester",
        "entry": "/play",
        "blockers": [],
        "cases": [
            {
                "id": r["id"],
                "actual": r["actual"],
                "sha256": sha,
                "evidence": "frames.json#" + r["id"],
            }
            for r in records
        ],
    }
    return receipt, trace


@pytest.mark.parametrize(
    "fault",
    [
        "none",
        "files_empty",
        "manifest_duplicate",
        "digest",
        "served",
        "artifact",
        "fragment",
        "key",
        "manifest_path",
        "repeated_case",
        "case_sha",
        "trace_project",
        "trace_sha",
        "trace_served",
        "execution_errors",
        "duplicate_rows",
        "actual",
        "raw",
        "missing_case",
        "extra_case",
        "oversize",
        "hidden",
    ],
)
async def test_evidence_checks_original_observations_and_project_binding(
    candidate: Candidate, fault: str
) -> None:
    run, plan, service, _ = candidate
    receipt, trace = evidence_receipt(plan)
    first = receipt["cases"][0]
    if fault in {"served", "artifact"}:
        receipt[fault + "_sha256"] = digest(b"wrong")
    if fault in {"fragment", "key", "manifest_path"}:
        first["evidence"] = {
            "fragment": "frames.json",
            "key": "frames.json#other",
            "manifest_path": "other.json#win",
        }[fault]
    if fault == "repeated_case":
        receipt["cases"].append(first.copy())
    if fault == "case_sha":
        first["sha256"] = digest(b"wrong")
    if fault in {"trace_project", "trace_sha", "trace_served"}:
        trace[
            {"trace_project": "project_id", "trace_sha": "sha256", "trace_served": "served_sha256"}[
                fault
            ]
        ] = "wrong"
    if fault == "execution_errors":
        trace["errors"] = ["browser error"]
    if fault == "duplicate_rows":
        trace["cases"].append(trace["cases"][0])
    if fault == "actual":
        first["actual"] = "different"
    if fault == "raw":
        trace["cases"][0]["raw"] = {}
    if fault == "missing_case":
        receipt["cases"].pop()
    if fault == "extra_case":
        trace["cases"].append({"id": "extra", "actual": "yes", "raw": {"frame": 2}})
    if fault == "oversize":
        trace["cases"][0]["raw"] = {"payload": "a" * 30000}
    source = json.dumps(trace).encode()
    service.file_bytes.return_value = source
    receipt["files"] = [
        {"path": "frames.json", "file_sha256": digest(b"wrong" if fault == "digest" else source)}
    ]
    if fault == "files_empty":
        receipt["files"] = []
    if fault == "manifest_duplicate":
        receipt["files"] *= 2
    if fault == "hidden":
        service.get.side_effect = NotFoundError(message="Hidden", details={})
    inp = nodes.EvidenceInput(receipt="QA_EVIDENCE_JSON " + json.dumps(receipt))
    result = await nodes.evidence(None, inp)
    if fault == "none":
        assert isinstance(result, Completed)
        assert (result.output.case_count, result.output.section_count) == (2, 1)
        section = json.loads(result.output.dossier)["sections"][0]
        assert section[0]["source"] == "frames.json#win"
        service.file_bytes.assert_awaited_once_with(run.auth, plan.project_id, path="frames.json")
    else:
        assert isinstance(result, Failed)
        assert result.error.code == ("NOT_FOUND" if fault == "hidden" else "CANDIDATE_REWORK")


@pytest.mark.parametrize(
    "scenario",
    [
        "complete",
        "create",
        "race_create",
        "active",
        "wrong_project",
        "same_version",
        "stored_bytes",
        "secret_type",
        "hidden",
        "wrong_flow",
        "failed",
        "cancelled",
        "returncode",
        "invalid_receipt",
        "unregistered_screenshot",
        "mismatch",
        "duplicate_cases",
        "browser_errors",
        "not_ok",
        "http_error",
    ],
)
async def test_retest_binds_workbench_task_and_original_evidence(
    candidate: Candidate, monkeypatch: pytest.MonkeyPatch, scenario: str
) -> None:
    run, plan, service, secret = candidate
    data = b"new build"
    sha = digest(data)
    trace = b'{"frames":[1,2]}'
    inp = nodes.RetestInput(
        contract=plan,
        project_id=uuid4() if scenario == "wrong_project" else plan.project_id,
        sha256=plan.candidate_sha256 if scenario == "same_version" else sha,
        task="agenticos-" + str(uuid4()),
        url="/play",
    )
    slug = "agenticos-" + str(
        uuid5(NAMESPACE_URL, f"candidate-retest:{run.workflow_run_id}:{run.node_run_id}:{sha}")
    )
    path = "/api/tasks/" + slug
    service.file_bytes.return_value = b"wrong" if scenario == "stored_bytes" else data
    if scenario == "hidden":
        service.get.side_effect = NotFoundError(message="Hidden", details={})
    if scenario == "secret_type":
        secret.open_for_address.return_value = None
    rows = [{"id": "win", "actual": "no" if scenario == "mismatch" else "yes"}]
    receipt = {
        "served_sha256": sha,
        "artifact_sha256": sha,
        "build_task": inp.task,
        "qa_task": slug,
        "project_id": str(plan.project_id),
        "workflow_run_id": str(run.workflow_run_id),
        "node_run_id": str(run.node_run_id),
        "trace_sha256": digest(trace),
        "cases": rows * 2 if scenario == "duplicate_cases" else rows,
        "ok": scenario != "not_ok",
        "errors": ["timeout"] if scenario == "browser_errors" else [],
        "screenshots": ["other.png" if scenario == "unregistered_screenshot" else "finish.png"],
    }
    if scenario == "invalid_receipt":
        receipt["trace_sha256"] = digest(b"unrelated")
    requests = []

    def serve(request: httpx.Request) -> httpx.Response:
        target = request.url.path
        assert request.headers["Authorization"] == "Bearer test-token"
        requests.append((request.method, target))
        if scenario == "http_error":
            return httpx.Response(503)
        if (request.method, target) == ("POST", "/api/tasks"):
            assert str(plan.project_id).encode() in request.content
            assert sha.encode() in request.content
            assert slug.encode() in request.content
            return httpx.Response(409 if scenario == "race_create" else 201)
        if (request.method, target) == ("POST", path + "/run"):
            return httpx.Response(200)
        if target == path:
            if scenario in {"create", "race_create"} and len(requests) == 1:
                return httpx.Response(404)
            job = {
                "active": {"state": "running"},
                "cancelled": {"state": "cancelled"},
                "returncode": {"returncode": 1},
            }.get(scenario)
            status = {
                "create": "idle",
                "race_create": "idle",
                "active": "running",
                "cancelled": "running",
                "failed": "failed",
            }.get(scenario, "completed")
            flow = "different" if scenario == "wrong_flow" else "agenticos-candidate-retest"
            return httpx.Response(
                200, json={"task": {"workflow": flow}, "status": {"status": status}, "job": job}
            )
        if target == path + "/artifacts/artifacts/qa.json":
            return httpx.Response(200, json=receipt)
        if target == path + "/artifacts/artifacts/trace.json":
            return httpx.Response(200, content=trace)
        assert target == path + "/artifacts/artifacts/finish.png"
        return httpx.Response(200, content=b"frame")

    client = httpx.AsyncClient
    monkeypatch.setattr(
        nodes.httpx,
        "AsyncClient",
        lambda **kwargs: client(transport=httpx.MockTransport(serve), **kwargs),
    )
    result = await nodes.retest(None, inp)
    if scenario in {"complete", "mismatch", "duplicate_cases", "browser_errors", "not_ok"}:
        assert isinstance(result, Completed)
        assert result.output.ok is (scenario == "complete")
        assert result.output.case_count == len(receipt["cases"])
        assert result.output.task == slug
        saved = {
            call.kwargs["path"]: call.kwargs["data"] for call in service.add_file.await_args_list
        }
        assert json.loads(saved[result.output.evidence_file])["verified"] is result.output.ok
        assert trace in saved.values()
        assert b"frame" in saved.values()
    elif scenario in {"create", "race_create", "active"}:
        assert isinstance(result, Waiting)
        assert result.resume_token == str(run.node_run_id)
        if scenario != "active":
            assert requests == [
                ("GET", path),
                ("POST", "/api/tasks"),
                ("GET", path),
                ("POST", path + "/run"),
            ]
        service.add_file.assert_not_awaited()
    else:
        assert isinstance(result, Failed)
        assert result.error.code == ("NOT_FOUND" if scenario == "hidden" else "CANDIDATE_REWORK")
        service.add_file.assert_not_awaited()
