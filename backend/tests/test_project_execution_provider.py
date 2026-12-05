"""The provider projection keeps runtime-only work and dependencies visible."""

import os
import unittest
from unittest.mock import patch
from uuid import uuid4

from app.services.project_execution_provider import (
    WorkbenchDetail,
    provider_for,
    workbench_state,
    workbench_steps,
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

    def test_provider_configuration_is_scoped_to_one_organization(self) -> None:
        org = uuid4()
        config = (
            f'{{"organization_id":"{org}","prototype":{{"endpoint":"http://localhost:43110"}}}}'
        )
        with patch.dict(os.environ, {"AGENTICOS_GAME_EXECUTION": config}):
            self.assertIsNotNone(provider_for(org, "prototype"))
            self.assertIsNone(provider_for(uuid4(), "prototype"))
            self.assertIsNone(provider_for(org, "review"))
