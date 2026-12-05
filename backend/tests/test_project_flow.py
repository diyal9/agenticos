"""Focused refusal and dependency checks for the project business flow."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from app.core.exceptions import BadRequestError, ConcurrentChangeError
from app.core.permissions import AuthContext
from app.schemas.project_flow import ReviewDecisionCreate
from app.services.project_flow import ProjectFlowService


class ProjectFlowRulesTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.org_id = uuid4()
        self.ctx = AuthContext(user_id=uuid4(), organization_id=self.org_id, role="owner")
        self.service = ProjectFlowService(AsyncMock())

    def test_stale_node_revision_is_refused(self) -> None:
        node = SimpleNamespace(key="style", revision=3)
        with self.assertRaises(ConcurrentChangeError):
            self.service._revision(node, 2)
        self.service._revision(node, 3)

    async def test_approval_requires_every_frozen_input(self) -> None:
        node = SimpleNamespace(key="review", required_inputs=["style", "prototype"])
        candidate = SimpleNamespace(input_versions={"style": str(uuid4())})
        with self.assertRaises(BadRequestError):
            await self.service._validate_inputs(self.ctx, uuid4(), node, candidate)

    async def test_approval_rejects_wrong_node_and_unapproved_version(self) -> None:
        style = SimpleNamespace(id=uuid4(), key="style")
        prototype = SimpleNamespace(id=uuid4(), key="prototype")
        style_version = SimpleNamespace(id=uuid4(), node_id=style.id)
        candidate = SimpleNamespace(input_versions={"style": str(style_version.id)})
        node = SimpleNamespace(key="review", required_inputs=["style"])
        with (
            patch("app.services.project_flow.flow_repo.nodes", new_callable=AsyncMock) as nodes,
            patch(
                "app.services.project_flow.flow_repo.deliverables", new_callable=AsyncMock
            ) as versions,
            patch(
                "app.services.project_flow.flow_repo.decisions", new_callable=AsyncMock
            ) as decisions,
        ):
            nodes.return_value = [style, prototype]
            versions.return_value = [style_version]
            decisions.return_value = []
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(self.ctx, uuid4(), node, candidate)
            decisions.return_value = [
                SimpleNamespace(
                    deliverable_id=style_version.id, dimension="overall", verdict="accepted"
                )
            ]
            await self.service._validate_inputs(self.ctx, uuid4(), node, candidate)
            style_version.node_id = prototype.id
            with self.assertRaises(BadRequestError):
                await self.service._validate_inputs(self.ctx, uuid4(), node, candidate)

    async def test_returned_candidate_cannot_be_accepted_overall(self) -> None:
        project_id = uuid4()
        deliverable_id = uuid4()
        flow = SimpleNamespace(id=uuid4(), project_id=project_id)
        node = SimpleNamespace(id=uuid4(), key="idea", revision=2)
        self.service.projects.get = AsyncMock()
        with (
            patch.object(self.service, "_node", new=AsyncMock(return_value=(flow, node))),
            patch("app.services.project_flow.flow_repo.deliverables", new=AsyncMock()) as versions,
            patch("app.services.project_flow.flow_repo.decisions", new=AsyncMock()) as decisions,
        ):
            versions.return_value = [SimpleNamespace(id=deliverable_id)]
            decisions.return_value = [SimpleNamespace(dimension="art", verdict="returned")]
            with self.assertRaises(BadRequestError):
                await self.service.decide(
                    self.ctx,
                    project_id,
                    "idea",
                    deliverable_id,
                    ReviewDecisionCreate(
                        dimension="overall", verdict="accepted", expected_node_revision=2
                    ),
                )


if __name__ == "__main__":
    unittest.main()
