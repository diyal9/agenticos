"""Business context survives filtered export without changing session identity."""

from collections.abc import Generator
from unittest.mock import Mock
from uuid import UUID, uuid4

import pytest
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.trace import Tracer

from app.core.config import settings
from app.core.langfuse_setup import _FilteredExporter, _ScopedBatchProcessor, export_scope

Tracing = tuple[UUID, Tracer, TracerProvider, Mock]


@pytest.fixture
def tracing(monkeypatch: pytest.MonkeyPatch) -> Generator[Tracing]:
    organization_id = uuid4()
    monkeypatch.setattr(settings, "LANGFUSE_ORGANIZATION_ID", organization_id)
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://work.example.test/")
    sink = Mock()
    provider = TracerProvider()
    provider.add_span_processor(_ScopedBatchProcessor(_FilteredExporter(sink)))
    yield organization_id, provider.get_tracer(__name__), provider, sink
    provider.shutdown()


def test_project_workflow_and_pinned_version_reach_each_observation(tracing: Tracing) -> None:
    org, tracer, provider, sink = tracing
    project, workflow, run, version, conversation = (uuid4() for _ in range(5))
    with (
        export_scope(
            org,
            session_id=conversation,
            project_id=project,
            project_name="小球对决",
            workflow_id=workflow,
            workflow_name="试玩反馈整理",
            workflow_run_id=run,
            workflow_version_id=version,
            workflow_version_number=2,
        ),
        tracer.start_as_current_span("workflow.admission"),
        export_scope(org),
        tracer.start_as_current_span("model"),
    ):
        pass
    provider.force_flush()
    spans = [s for c in sink.export.call_args_list for s in c.args[0]]
    assert len(spans) == 2
    for span in spans:
        a = span.attributes
        assert a["langfuse.session.id"] == str(conversation)
        assert a["langfuse.trace.name"] == "小球对决 · 试玩反馈整理 · v2"
        expected = {
            "business_project_id": str(project),
            "business_project_name": "小球对决",
            "business_project_url": f"https://work.example.test/projects/{project}",
            "workflow_id": str(workflow),
            "workflow_name": "试玩反馈整理",
            "workflow_version_number": "2",
            "workflow_version_id": str(version),
            "workflow_run_url": f"https://work.example.test/workflows/{workflow}/runs/{run}",
        }
        for key, value in expected.items():
            assert a["langfuse.trace.metadata." + key] == value


def test_switched_context_clears_parent_name_version_and_run(tracing: Tracing) -> None:
    org, tracer, provider, sink = tracing
    project, workflow = uuid4(), uuid4()
    with (
        export_scope(
            org,
            project_id=uuid4(),
            project_name="Parent project",
            workflow_id=uuid4(),
            workflow_name="Parent workflow",
            workflow_run_id=uuid4(),
            workflow_version_id=uuid4(),
            workflow_version_number=8,
        ),
        export_scope(org, project_id=project, workflow_id=workflow),
        tracer.start_as_current_span("workflow.admission"),
    ):
        pass
    with export_scope(org), tracer.start_as_current_span("chat.turn"):
        pass
    provider.force_flush()
    switched, ordinary = [s.attributes for c in sink.export.call_args_list for s in c.args[0]]
    assert switched["langfuse.trace.metadata.business_project_id"] == str(project)
    assert switched["langfuse.trace.metadata.workflow_id"] == str(workflow)
    assert "langfuse.trace.name" not in switched
    for key in [
        "business_project_name",
        "workflow_name",
        "workflow_version_number",
        "workflow_version_id",
        "workflow_run_id",
        "workflow_run_url",
    ]:
        assert "langfuse.trace.metadata." + key not in switched
    assert not any("business_project" in k or "workflow" in k for k in ordinary)


@pytest.mark.security
def test_foreign_tenant_and_unbound_names_do_not_inherit_business_context(tracing: Tracing) -> None:
    org, tracer, provider, sink = tracing
    with (
        export_scope(uuid4(), project_id=uuid4(), project_name="Private project"),
        export_scope(org, project_name="Unbound", workflow_name="Unbound"),
        tracer.start_as_current_span("chat.turn"),
    ):
        pass
    provider.force_flush()
    a = sink.export.call_args.args[0][0].attributes
    assert not any("business_project" in k or "workflow" in k for k in a)


def test_new_draft_run_of_the_same_workflow_does_not_keep_the_published_version(
    tracing: Tracing,
) -> None:
    org, tracer, provider, sink = tracing
    workflow, project, new_run = uuid4(), uuid4(), uuid4()
    with (
        export_scope(
            org,
            project_id=project,
            project_name="Old project",
            workflow_id=workflow,
            workflow_name="Old name",
            workflow_run_id=uuid4(),
            workflow_version_id=uuid4(),
            workflow_version_number=4,
        ),
        export_scope(org, project_id=project, workflow_id=workflow, workflow_run_id=new_run),
        tracer.start_as_current_span("workflow.admission"),
    ):
        pass
    provider.force_flush()
    a = sink.export.call_args.args[0][0].attributes
    assert a["langfuse.trace.metadata.workflow_run_id"] == str(new_run)
    assert a["langfuse.trace.metadata.workflow_run_url"].endswith(f"/runs/{new_run}")
    for key in [
        "workflow_name",
        "workflow_version_id",
        "workflow_version_number",
        "business_project_name",
    ]:
        assert "langfuse.trace.metadata." + key not in a
    assert "langfuse.trace.name" not in a


@pytest.mark.parametrize(
    "base",
    [
        "javascript:alert(1)",
        "https://user:password@example.test",
        "https://example.test/?token=private",
        "https://example.test/#private",
        "https://example.test:invalid",
        "https://example.test/hidden\\path",
        "https://example.test/hidden path",
        "https:///missing-host",
    ],
)
def test_links_never_export_credentials_or_unsafe_console_urls(
    tracing: Tracing, monkeypatch: pytest.MonkeyPatch, base: str
) -> None:
    org, tracer, provider, sink = tracing
    monkeypatch.setattr(settings, "FRONTEND_URL", base)
    with (
        export_scope(org, project_id=uuid4(), workflow_id=uuid4(), workflow_run_id=uuid4()),
        tracer.start_as_current_span("workflow.admission"),
    ):
        pass
    provider.force_flush()
    a = sink.export.call_args.args[0][0].attributes
    assert "langfuse.trace.metadata.workflow_id" in a
    assert not any(k.endswith("_url") for k in a)


def test_version_change_drops_stale_number_and_business_names_are_scrubbed(
    tracing: Tracing,
) -> None:
    org, tracer, provider, sink = tracing
    with (
        export_scope(
            org,
            project_id=uuid4(),
            project_name="secret=do-not-export\n" + "项目" * 300,
            workflow_id=uuid4(),
            workflow_name="Feedback",
            workflow_version_id=uuid4(),
            workflow_version_number=1,
        ),
        export_scope(org, workflow_version_id=uuid4()),
        tracer.start_as_current_span("workflow.admission"),
    ):
        pass
    provider.force_flush()
    a = sink.export.call_args.args[0][0].attributes
    assert "do-not-export" not in str(a)
    assert len(str(a["langfuse.trace.metadata.business_project_name"])) == 256
    assert "langfuse.trace.metadata.workflow_version_number" not in a
