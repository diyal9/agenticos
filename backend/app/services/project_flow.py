"""The project's stable business milestones and version-specific human decisions."""

from collections import defaultdict
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import (
    AlreadyExistsError,
    BadRequestError,
    ConcurrentChangeError,
    NotFoundError,
)
from app.core.permissions import AuthContext, Perm
from app.db.models.project_flow import DeliverableVersion, FlowNode, ProjectFlow
from app.repositories import project_flow as flow_repo
from app.schemas.project_flow import (
    DeliverableVersionCreate,
    DeliverableVersionRead,
    FlowNodeRead,
    ProjectFlowRead,
    ReviewDecisionCreate,
    ReviewDecisionRead,
)
from app.services.project import ProjectService

MOBILE_GAME_TEMPLATE: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("idea", ()),
    ("brief", ("idea",)),
    ("style", ("brief",)),
    ("prototype", ("brief",)),
    ("review", ("style", "prototype")),
    ("production", ("review",)),
    ("device", ("production",)),
)


class ProjectFlowService:
    """Owns the business graph; native and Workbench execution remain separate."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.projects = ProjectService(db)

    async def read(self, ctx: AuthContext, project_id: UUID) -> ProjectFlowRead | None:
        await self.projects.get(ctx, project_id)
        flow = await flow_repo.get_flow(
            self.db, organization_id=ctx.organization_id, project_id=project_id
        )
        if flow is None:
            return None
        nodes = await flow_repo.nodes(self.db, organization_id=ctx.organization_id, flow_id=flow.id)
        versions = await flow_repo.deliverables(
            self.db, organization_id=ctx.organization_id, node_ids=[node.id for node in nodes]
        )
        decisions = await flow_repo.decisions(
            self.db,
            organization_id=ctx.organization_id,
            deliverable_ids=[version.id for version in versions],
        )
        by_version: dict[UUID, list[ReviewDecisionRead]] = defaultdict(list)
        for decision in decisions:
            by_version[decision.deliverable_id].append(ReviewDecisionRead.model_validate(decision))
        by_node: dict[UUID, list[DeliverableVersionRead]] = defaultdict(list)
        for version in versions:
            by_node[version.node_id].append(
                DeliverableVersionRead.model_validate(version).model_copy(
                    update={"decisions": by_version[version.id]}
                )
            )
        return ProjectFlowRead(
            id=flow.id,
            project_id=project_id,
            template_key=flow.template_key,
            template_version=flow.template_version,
            nodes=[
                FlowNodeRead.model_validate(node).model_copy(
                    update={"deliverables": by_node[node.id]}
                )
                for node in nodes
            ],
        )

    async def initialize(
        self, ctx: AuthContext, project_id: UUID, template_key: str
    ) -> ProjectFlowRead:
        if template_key != "mobile-game":
            raise BadRequestError(
                message="Unknown project flow template", details={"template_key": template_key}
            )
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)
        flow = await flow_repo.get_flow(
            self.db, organization_id=ctx.organization_id, project_id=project_id
        )
        if flow is None:
            flow = await flow_repo.create_flow(
                self.db, organization_id=ctx.organization_id, project_id=project_id
            )
            for position, (key, required_inputs) in enumerate(MOBILE_GAME_TEMPLATE):
                await flow_repo.create_node(
                    self.db,
                    organization_id=ctx.organization_id,
                    flow_id=flow.id,
                    key=key,
                    position=position,
                    required_inputs=list(required_inputs),
                )
        result = await self.read(ctx, project_id)
        assert result is not None
        return result

    async def add_deliverable(
        self, ctx: AuthContext, project_id: UUID, node_key: str, data: DeliverableVersionCreate
    ) -> ProjectFlowRead:
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_USE)
        actor = self._actor(ctx)
        flow, node = await self._node(ctx, project_id, node_key)
        self._revision(node, data.expected_node_revision)
        existing = await flow_repo.deliverables(
            self.db, organization_id=ctx.organization_id, node_ids=[node.id]
        )
        if any(item.kind == data.kind and item.version == data.version for item in existing):
            raise AlreadyExistsError(
                message="This deliverable version already exists",
                details={"node_key": node_key, "kind": data.kind, "version": data.version},
            )
        if set(data.input_versions) - set(node.required_inputs):
            raise BadRequestError(
                message="An input version names a node outside this milestone's dependencies",
                details={"node_key": node_key},
            )
        await flow_repo.create_deliverable(
            self.db,
            organization_id=ctx.organization_id,
            node=node,
            kind=data.kind,
            version=data.version,
            reference_url=str(data.reference_url) if data.reference_url is not None else None,
            external_task_id=data.external_task_id,
            input_versions=data.input_versions,
            created_by_user_id=actor,
        )
        result = await self.read(ctx, flow.project_id)
        assert result is not None
        return result

    async def decide(
        self,
        ctx: AuthContext,
        project_id: UUID,
        node_key: str,
        deliverable_id: UUID,
        data: ReviewDecisionCreate,
    ) -> ProjectFlowRead:
        await self.projects.get(ctx, project_id, perm=Perm.PROJECTS_EDIT)
        actor = self._actor(ctx)
        flow, node = await self._node(ctx, project_id, node_key)
        self._revision(node, data.expected_node_revision)
        versions = await flow_repo.deliverables(
            self.db, organization_id=ctx.organization_id, node_ids=[node.id]
        )
        version = next((item for item in versions if item.id == deliverable_id), None)
        if version is None:
            raise NotFoundError(
                message="Deliverable version not found", details={"deliverable_id": deliverable_id}
            )
        previous = await flow_repo.decisions(
            self.db, organization_id=ctx.organization_id, deliverable_ids=[deliverable_id]
        )
        if any(item.dimension == data.dimension for item in previous):
            raise AlreadyExistsError(
                message="This aspect was already decided for this version; register a new candidate",
                details={"deliverable_id": deliverable_id, "dimension": data.dimension},
            )
        if data.verdict == "returned" and not data.note:
            raise BadRequestError(
                message="Explain what must change before resubmission", details={}
            )
        if data.verdict == "accepted" and data.dimension == "overall":
            if any(item.verdict == "returned" for item in previous):
                raise BadRequestError(
                    message="A returned candidate cannot be approved; register a new version",
                    details={"deliverable_id": deliverable_id},
                )
            if node.key == "review":
                accepted_aspects = {
                    item.dimension for item in previous if item.verdict == "accepted"
                }
                if not {"gameplay", "art"}.issubset(accepted_aspects):
                    raise BadRequestError(
                        message="Gameplay and art must both be accepted before handoff",
                        details={"deliverable_id": deliverable_id},
                    )
            await self._validate_inputs(ctx, flow.id, node, version)
        await flow_repo.create_decision(
            self.db,
            organization_id=ctx.organization_id,
            node=node,
            deliverable_id=deliverable_id,
            dimension=data.dimension,
            verdict=data.verdict,
            note=data.note,
            reviewer_user_id=actor,
        )
        result = await self.read(ctx, flow.project_id)
        assert result is not None
        return result

    async def _node(
        self, ctx: AuthContext, project_id: UUID, key: str
    ) -> tuple[ProjectFlow, FlowNode]:
        flow = await flow_repo.get_flow(
            self.db, organization_id=ctx.organization_id, project_id=project_id
        )
        if flow is None:
            raise NotFoundError(
                message="Project flow not found", details={"project_id": project_id}
            )
        nodes = await flow_repo.nodes(self.db, organization_id=ctx.organization_id, flow_id=flow.id)
        node = next((item for item in nodes if item.key == key), None)
        if node is None:
            raise NotFoundError(message="Flow node not found", details={"node_key": key})
        return flow, node

    async def _validate_inputs(
        self, ctx: AuthContext, flow_id: UUID, node: FlowNode, version: DeliverableVersion
    ) -> None:
        if set(version.input_versions) != set(node.required_inputs):
            raise BadRequestError(
                message="Select every required input version before approval",
                details={"node_key": node.key},
            )
        nodes = await flow_repo.nodes(self.db, organization_id=ctx.organization_id, flow_id=flow_id)
        by_key = {item.key: item for item in nodes}
        versions = await flow_repo.deliverables(
            self.db, organization_id=ctx.organization_id, node_ids=[item.id for item in nodes]
        )
        by_id = {str(item.id): item for item in versions}
        selected: list[DeliverableVersion] = []
        for key, version_id in version.input_versions.items():
            item = by_id.get(version_id)
            if item is None or item.node_id != by_key[key].id:
                raise BadRequestError(
                    message="An input version does not belong to its required node",
                    details={"node_key": key},
                )
            selected.append(item)
        decisions = await flow_repo.decisions(
            self.db,
            organization_id=ctx.organization_id,
            deliverable_ids=[item.id for item in selected],
        )
        accepted = {
            item.deliverable_id
            for item in decisions
            if item.dimension == "overall" and item.verdict == "accepted"
        }
        if any(item.id not in accepted for item in selected):
            raise BadRequestError(
                message="Every required input version must be approved",
                details={"node_key": node.key},
            )

    @staticmethod
    def _actor(ctx: AuthContext) -> UUID:
        return ctx.subject_id

    @staticmethod
    def _revision(node: FlowNode, expected: int) -> None:
        if node.revision != expected:
            raise ConcurrentChangeError(
                message="This milestone changed; reload before submitting",
                details={"node_key": node.key, "revision": node.revision},
            )
