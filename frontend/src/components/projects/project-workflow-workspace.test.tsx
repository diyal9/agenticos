import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProjectFlowDetails, useMilestoneWorkflow } from "@/hooks/use-project-flow";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { useProjectResources } from "@/hooks/use-project-resources";
import { useWorkflow, useWorkflowVersion } from "@/hooks/use-workflows";
import { getWorkflowRun } from "@/lib/workflows/runs-api";
import type { FlowNode } from "@/lib/project-flow-api";
import type { ProjectWorkflow, ProjectWorkflowRun } from "@/lib/project-workflow-api";
import type { WorkflowRunRead } from "@/lib/workflows/types";
import type { Project } from "@/types/projects";
import { ProjectWorkflowWorkspace } from "./project-workflow-workspace";

const state = vi.hoisted(() => ({
  initialNode: null as string | null,
  flowRetry: vi.fn(),
  stageRetry: vi.fn(),
  detailRetry: vi.fn(),
  versionRetry: vi.fn(),
  start: vi.fn(),
}));
vi.mock("@/hooks/use-url-state", () => ({
  useUrlState: () => useState<string | null>(state.initialNode),
}));
vi.mock("@/hooks/use-project-flow", () => ({
  useProjectFlowDetails: vi.fn(),
  useMilestoneWorkflow: vi.fn(),
}));
vi.mock("@/hooks/use-project-workflow", () => ({ useProjectWorkflow: vi.fn() }));
vi.mock("@/hooks/use-project-resources", () => ({ useProjectResources: vi.fn() }));
vi.mock("@/hooks/use-workflows", () => ({ useWorkflow: vi.fn(), useWorkflowVersion: vi.fn() }));
vi.mock("@/lib/workflows/runs-api", () => ({ getWorkflowRun: vi.fn() }));
vi.mock("./project-native-run-view", () => ({
  ProjectNativeRunView: ({ runId }: { runId: string }) => <output>Native run {runId}</output>,
  ProjectWorkflowGraph: ({ graph }: { graph: { entry_node_id: string } }) => (
    <output>Frozen graph {graph.entry_node_id}</output>
  ),
}));

const project = { id: "project", can_use: true } as Project;
const idea: FlowNode = {
  id: "idea",
  key: "idea",
  required_inputs: [],
  required_outputs: ["concept"],
  deliverables: [],
  conversation_id: null,
  revision: 1,
};
function accepted(node: FlowNode): FlowNode {
  return {
    ...node,
    deliverables: node.required_outputs.map((kind) => ({
      id: node.id + "-" + kind,
      kind,
      version: "v1",
      summary: "Reviewed deliverable",
      source_message_id: null,
      legacy_whole_node: false,
      reference_url: null,
      external_task_id: null,
      input_versions: {},
      created_at: "2026-12-10T12:00:00Z",
      decisions: [
        {
          id: node.id + "-review",
          dimension: "overall",
          verdict: "accepted",
          note: "Accepted",
          reviewer_user_id: "reviewer",
          created_at: "2026-12-10T12:01:00Z",
        },
      ],
    })),
  };
}
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
function setFlow(nodes: FlowNode[] | null, error: Error | null = null, isLoading = false) {
  vi.mocked(useProjectFlowDetails).mockReturnValue({
    data: nodes === null ? null : { nodes },
    error,
    isLoading,
    refetch: state.flowRetry,
  } as unknown as ReturnType<typeof useProjectFlowDetails>);
}
function setPhase({
  ids = [],
  error = null,
  loading = false,
  startError = null,
  pending = false,
}: {
  ids?: string[];
  error?: Error | null;
  loading?: boolean;
  startError?: Error | null;
  pending?: boolean;
} = {}) {
  vi.mocked(useMilestoneWorkflow).mockReturnValue({
    query: {
      data:
        loading || error
          ? undefined
          : { id: "idea-flow", name: "Idea", can_start: true, run_ids: ids },
      isLoading: loading,
      error,
      refetch: state.stageRetry,
    },
    start: { mutate: state.start, error: startError, isPending: pending },
  } as unknown as ReturnType<typeof useMilestoneWorkflow>);
}
function setPublished({
  versionId = "published",
  detailLoading = false,
  versionLoading = false,
  detailError = null,
  versionError = null,
}: {
  versionId?: string | null;
  detailLoading?: boolean;
  versionLoading?: boolean;
  detailError?: Error | null;
  versionError?: Error | null;
} = {}) {
  vi.mocked(useWorkflow).mockReturnValue({
    workflow: detailLoading ? null : { current_version_id: versionId },
    isLoading: detailLoading,
    error: detailError,
    refetch: state.detailRetry,
  } as unknown as ReturnType<typeof useWorkflow>);
  vi.mocked(useWorkflowVersion).mockReturnValue({
    version:
      versionId && !versionLoading && !versionError
        ? { version: 3, graph: { entry_node_id: "published-start" } }
        : null,
    isLoading: versionLoading,
    error: versionError,
    refetch: state.versionRetry,
  } as unknown as ReturnType<typeof useWorkflowVersion>);
}
function run(id: string, created_at: string | null = "2026-12-10T12:00:00Z"): WorkflowRunRead {
  return {
    id,
    workflow_id: "idea-flow",
    workflow_version_id: "published",
    status: "succeeded",
    mode: "real",
    triggered_by: "manual",
    budget_limit: null,
    spent_cost: 0,
    cost_is_partial: false,
    deadline_at: null,
    paused_reason: null,
    error: null,
    output: null,
    root_run_id: id,
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    can_cancel: false,
    started_at: null,
    ended_at: null,
    created_at,
  };
}
function setMain(data: ProjectWorkflow | null) {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data,
    isLoading: false,
    error: null,
    start: { mutate: state.start, isPending: false, error: null },
  } as unknown as ReturnType<typeof useProjectWorkflow>);
}
beforeEach(() => {
  vi.clearAllMocks();
  state.initialNode = null;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setFlow([idea]);
  setPhase();
  setPublished();
  setMain(null);
  vi.mocked(useProjectResources).mockReturnValue({
    data: { items: [] },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useProjectResources>);
  vi.mocked(getWorkflowRun).mockImplementation(async (id) => run(id));
});
afterEach(() => client.clear());

it("retries a refused phase-list read without replacing it with empty project history", async () => {
  setFlow(null, null, true);
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  setFlow(null, new Error("Phase list unavailable"));
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.flowRetry).toHaveBeenCalledOnce();
  setFlow([idea]);
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Frozen graph published-start")).toBeVisible();
});

it("keeps a stage binding refusal distinct from loading and retries the same stage", async () => {
  setPhase({ loading: true });
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  setPhase({ error: new Error("Stage binding unavailable") });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Stage binding unavailable");
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.stageRetry).toHaveBeenCalledOnce();
  setPhase();
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Frozen graph published-start")).toBeVisible();
});

it("starts a stage with exact reference text, preserves a refused draft, and follows its admitted run", async () => {
  const user = userEvent.setup();
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  await user.click(screen.getByRole("button", { name: "Start workflow" }));
  const brief = screen.getByRole("textbox", { name: "Project brief and accepted inputs" });
  const reference = screen.getByRole("textbox", { name: "Existing candidate receipt (optional)" });
  const form = brief.closest("form");
  if (!form) throw new Error("Stage start form is missing");
  const submit = within(form).getByRole("button", { name: "Start workflow" });
  expect(submit).toBeDisabled();
  await user.type(brief, "  Keep this exact objective  ");
  await user.type(reference, "  Candidate source and receipt  ");
  await user.click(submit);
  expect(state.start).toHaveBeenLastCalledWith(
    { brief: "Keep this exact objective", reference: "  Candidate source and receipt  " },
    expect.objectContaining({ onSuccess: expect.any(Function) }),
  );
  setPhase({ pending: true });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(submit).toBeDisabled();
  setPhase({ startError: new Error("Admission temporarily refused") });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Admission temporarily refused");
  expect(brief).toHaveValue("  Keep this exact objective  ");
  expect(reference).toHaveValue("  Candidate source and receipt  ");
  await user.click(submit);
  const call = state.start.mock.calls.at(-1);
  if (!call) throw new Error("The retry was not admitted");
  const options = call[1] as { onSuccess: (value: WorkflowRunRead) => void };
  await act(async () => options.onSuccess(run("new-stage-run")));
  expect(screen.getByText("Frozen graph published-start")).toBeVisible();
  setPhase({ ids: ["new-stage-run"] });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(await screen.findByText("Native run new-stage-run")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Project brief and accepted inputs" })).toBeNull();
});

it("keeps the published graph loading until its actual version resolves and retries version refusal", async () => {
  setPublished({ detailLoading: true });
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  setPublished({ versionLoading: true });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  setPublished({ versionError: new Error("Published version unavailable") });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.detailRetry).toHaveBeenCalledOnce();
  expect(state.versionRetry).toHaveBeenCalledOnce();
  setPublished();
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Frozen graph published-start")).toBeVisible();
});

it("retries a denied workflow definition without requesting a nonexistent version", async () => {
  setPublished({ versionId: null, detailError: new Error("Definition unavailable") });
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(state.detailRetry).toHaveBeenCalledOnce();
  expect(state.versionRetry).not.toHaveBeenCalled();
  setPublished({ versionId: null });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("This stage workflow has no published version.")).toBeVisible();
});

it("switches phase panels and defaults to the first stage when every stage is complete", async () => {
  const brief = {
    ...idea,
    id: "brief",
    key: "brief",
    required_inputs: ["idea"],
    required_outputs: ["brief"],
  };
  setFlow([accepted(idea), accepted(brief)]);
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  const navigation = within(screen.getByRole("group", { name: "Project stages" }));
  await userEvent.click(navigation.getByRole("button", { name: "Project stages" }));
  await userEvent.click(navigation.getByRole("button", { name: "Current execution" }));
  const phases = within(screen.getByRole("complementary", { name: "Project stages" }));
  expect(phases.getByRole("button", { name: /Game idea/ })).toHaveAttribute("aria-current", "step");
  await userEvent.click(phases.getByRole("button", { name: /Product brief/ }));
  expect(useMilestoneWorkflow).toHaveBeenLastCalledWith("project", "brief");
  view.rerender(<ProjectWorkflowWorkspace project={{ ...project, can_use: false }} />);
  expect(screen.queryByRole("button", { name: "Start workflow" })).toBeNull();
});

it("waits for requested run reads and never renders a result belonging to another workflow", async () => {
  let finish: ((value: WorkflowRunRead) => void) | undefined;
  vi.mocked(getWorkflowRun).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  setPhase({ ids: ["requested"] });
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  await waitFor(() => expect(finish).toBeDefined());
  await act(async () => finish?.({ ...run("requested"), workflow_id: "other-flow" }));
  expect(await screen.findByText("Frozen graph published-start")).toBeVisible();
  expect(screen.queryByText("Native run requested")).toBeNull();
  vi.mocked(getWorkflowRun).mockImplementation(async (id) =>
    run(id, id === "undated" ? null : "2026-12-11"),
  );
  setPhase({ ids: ["dated", "undated"] });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(await screen.findByText("Native run dated")).toBeVisible();
  setPhase({ ids: ["undated", "dated"] });
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Native run dated")).toBeVisible();
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "History" }), "undated");
  expect(screen.getByText("Native run undated")).toBeVisible();
  expect(screen.getByRole("option", { name: "undated · undated" })).toBeInTheDocument();
});

it("shows a selected run refusal instead of silently substituting another successful run", async () => {
  state.initialNode = "idea";
  vi.mocked(getWorkflowRun).mockImplementation(async (id) => {
    if (id === "denied") throw new Error("Selected run unavailable");
    return run(id);
  });
  setPhase({ ids: ["denied", "other-success"] });
  render(<ProjectWorkflowWorkspace project={project} linkedRunId="denied" />, { wrapper });
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Selected run unavailable"),
  );
  expect(screen.queryByText("Native run other-success")).toBeNull();
});

it("switches linked workflow panels and keeps run selection when returning from the stage list", async () => {
  setFlow([]);
  const root: ProjectWorkflowRun = {
    id: "root",
    workflow_id: "main",
    workflow_version_id: "published",
    root_run_id: "root",
    retry_of_run_id: null,
    causation_run_id: null,
    depth: 0,
    status: "succeeded",
    triggered_by: "manual",
    created_at: "",
  };
  setMain({
    id: "main",
    name: "Main production",
    can_start: false,
    supports_brief_form: false,
    run_ids: ["root"],
    runs: [root],
    truncated: false,
  });
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  const navigation = within(screen.getByRole("group", { name: "Linked stages" }));
  await userEvent.click(navigation.getByRole("button", { name: "Linked stages" }));
  await userEvent.click(navigation.getByRole("button", { name: "Run graph" }));
  expect(screen.getByText("Native run root")).toBeVisible();
  expect(screen.getByRole("option", { name: "root" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Project discussion" })).toHaveAttribute(
    "href",
    "/projects/project?tab=chats",
  );
});
