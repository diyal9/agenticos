"""Team templates point to a protected source and retain portable, frozen versions."""

import uuid

from pydantic import JsonValue
from sqlalchemy import (
    Boolean,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class WorkflowTemplate(Base, TimestampMixin):
    __tablename__ = "workflow_templates"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    source_workflow_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), index=True)
    name: Mapped[str] = mapped_column(String(128))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    current_version: Mapped[int] = mapped_column(Integer, default=1)

    __table_args__ = (
        UniqueConstraint("organization_id", "id", name="uq_workflow_template_org_id"),
        ForeignKeyConstraint(
            ["organization_id", "source_workflow_id"],
            ["workflows.organization_id", "workflows.id"],
            ondelete="NO ACTION",
            deferrable=True,
            initially="DEFERRED",
            name="workflow_template_source_fkey",
        ),
    )

    def __repr__(self) -> str:
        return f"<WorkflowTemplate(id={self.id}, version={self.current_version})>"


class WorkflowTemplateVersion(Base, TimestampMixin):
    __tablename__ = "workflow_template_versions"

    id: Mapped[uuid.UUID] = mapped_column(
        PG_UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), index=True)
    template_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True), index=True)
    version: Mapped[int] = mapped_column(Integer)
    source_version_id: Mapped[uuid.UUID] = mapped_column(PG_UUID(as_uuid=True))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    # JsonValue is the typed portable document boundary; no credential-bearing graph is stored.
    document: Mapped[dict[str, JsonValue]] = mapped_column(JSONB)

    __table_args__ = (
        UniqueConstraint("template_id", "version", name="uq_workflow_template_version"),
        ForeignKeyConstraint(
            ["organization_id", "template_id"],
            ["workflow_templates.organization_id", "workflow_templates.id"],
            ondelete="CASCADE",
            name="workflow_template_version_template_fkey",
        ),
    )

    def __repr__(self) -> str:
        return f"<WorkflowTemplateVersion(template={self.template_id}, version={self.version})>"
