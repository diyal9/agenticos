"""The provider projection keeps runtime-only work and dependencies visible."""

import os
import unittest
from hashlib import sha256
from unittest.mock import patch
from uuid import uuid4

import httpx

from app.core.exceptions import ExternalServiceError
from app.schemas.project_flow import ExecutionRecord, WebBuildReceipt
from app.services.project_execution_provider import (
    ExecutionProvider,
    ProviderSettings,
    WorkbenchDetail,
    provider_for,
    workbench_attention,
    workbench_state,
    workbench_steps,
)


class ProjectBuildReceiptTest(unittest.IsolatedAsyncioTestCase):
    async def test_build_download_rejects_zip_that_differs_from_receipt(self) -> None:
        archive = b"workbench build"
        receipt = WebBuildReceipt(
            target="web",
            task="agenticos-test",
            prototype_sha256="a" * 64,
            build_sha256=sha256(archive).hexdigest(),
            signed_versions={},
        )
        endpoint = "https://workbench.example"
        provider = ExecutionProvider(ProviderSettings.model_validate({"endpoint": endpoint}), None)

        def download(request: httpx.Request) -> httpx.Response:
            self.assertEqual(
                request.url.path, "/api/tasks/agenticos-test/artifacts/artifacts/web-release.zip"
            )
            return httpx.Response(200, content=archive)

        with patch.object(
            provider,
            "_client",
            new=lambda: httpx.AsyncClient(
                base_url=endpoint, transport=httpx.MockTransport(download)
            ),
        ):
            self.assertEqual(await provider.web_build_bytes(receipt), archive)
            with self.assertRaises(ExternalServiceError):
                await provider.web_build_bytes(
                    receipt.model_copy(update={"build_sha256": "b" * 64})
                )

    async def test_receipt_must_match_the_signed_archive(self) -> None:
        ids = {"review/gameplay_review": uuid4()}
        execution = ExecutionRecord(
            id="agenticos-release",
            external_id="agenticos-release",
            objective="Web acceptance",
            input_versions=ids,
            prototype_sha256="a" * 64,
        )
        content = {
            "target": "web",
            "task": execution.external_id,
            "prototype_sha256": "a" * 64,
            "build_sha256": "b" * 64,
            "signed_versions": {key: str(value) for key, value in ids.items()},
        }
        endpoint = "https://workbench.example"
        provider = ExecutionProvider(ProviderSettings.model_validate({"endpoint": endpoint}), None)

        def respond(request: httpx.Request) -> httpx.Response:
            self.assertTrue(request.url.path.endswith("/artifacts/artifacts/web-release.json"))
            return httpx.Response(200, json=content)

        def client() -> httpx.AsyncClient:
            return httpx.AsyncClient(base_url=endpoint, transport=httpx.MockTransport(respond))

        with patch.object(provider, "_client", new=client):
            actual = await provider._build_receipt("api/tasks/agenticos-release", execution)
            self.assertIsNotNone(actual)
            content["prototype_sha256"] = "c" * 64
            self.assertIsNone(
                await provider._build_receipt("api/tasks/agenticos-release", execution)
            )


class ProjectExecutionProviderTest(unittest.TestCase):
    def test_projection_includes_new_steps_from_the_current_run(self) -> None:
        task = WorkbenchDetail.model_validate(
            {
                "task": {"slug": "agenticos-test"},
                "workflow_ui": {
                    "steps": {"plan": {"label_zh": "研发计划"}, "verify": {"label_zh": "验收"}},
                    "edges": [{"from": "plan", "to": "verify", "kind": "next"}],
                },
                "status": {"steps": {"plan": "done", "recheck-android": "running"}},
            }
        )
        plan, verify, dynamic = workbench_steps(task)
        self.assertEqual((plan.title, plan.status), ("研发计划", "done"))
        self.assertEqual(verify.dependencies, ["plan"])
        self.assertEqual((dynamic.id, dynamic.status), ("recheck-android", "running"))

    def test_human_or_error_pause_is_not_shown_as_success(self) -> None:
        detail = WorkbenchDetail.model_validate(
            {"task": {"slug": "agenticos-test"}, "job": {"state": "finished", "returncode": 2}}
        )
        self.assertEqual(workbench_state(detail), "parked")

    def test_uses_workbench_order_and_only_shows_current_human_actions(self) -> None:
        detail = WorkbenchDetail.model_validate(
            {
                "task": {"slug": "agenticos-test"},
                "workflow_ui": {
                    "steps": {
                        "approve": {"label_zh": "复核预检结果", "type": "gate"},
                        "preflight": {"label_zh": "执行预检", "type": "script"},
                        "closed": {"label_zh": "流程结束", "type": "terminal"},
                    }
                },
                "job": {"state": "finished", "returncode": 2},
                "status": {
                    "step_order": ["preflight", "approve", "closed"],
                    "steps": {"preflight": "done", "approve": "waiting", "closed": "pending"},
                },
                "pending_gates": [{"node": "approve", "gate_id": "release"}],
            }
        )
        self.assertEqual(
            [(step.id, step.status) for step in workbench_steps(detail)],
            [("preflight", "done"), ("approve", "waiting")],
        )
        self.assertEqual(
            [(item.step_id, item.kind) for item in workbench_attention(detail, "parked")],
            [("approve", "approval")],
        )
        self.assertEqual(workbench_attention(detail, "finished"), [])

    def test_provider_configuration_is_scoped_to_one_organization(self) -> None:
        org = uuid4()
        config = (
            f'{{"organization_id":"{org}","prototype":{{"endpoint":"http://localhost:43110"}}}}'
        )
        with patch.dict(os.environ, {"AGENTICOS_GAME_EXECUTION": config}):
            self.assertIsNotNone(provider_for(org, "prototype"))
            self.assertIsNone(provider_for(uuid4(), "prototype"))
            self.assertIsNone(provider_for(org, "review"))
