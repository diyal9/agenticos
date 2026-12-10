import type { WorkflowRunRead } from "@/lib/workflows/types";
import { useProjectMilestoneRuns } from "@/hooks/use-project-milestone-runs";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useProjectWorkflowEntries } from "@/hooks/use-project-workflow-entries";
import { useProjectFlowDetails } from "@/hooks/use-project-flow";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { usePermissions } from "@/hooks/use-permissions";
import { Perm } from "@/types/permissions";
import type { Project } from "@/types/projects";
import type { DeliverableVersion, FlowNode } from "@/lib/project-flow-api";
import { ProjectProgressOverview } from "./project-progress-overview";

vi.mock("@/hooks/use-project-workflow-entries", () => ({ useProjectWorkflowEntries: vi.fn() }));
vi.mock("@/hooks/use-project-flow", () => ({ useProjectFlowDetails: vi.fn() }));
vi.mock("@/hooks/use-project-workflow", () => ({ useProjectWorkflow: vi.fn() }));
vi.mock("@/components/workflows/runs/run-handoff", () => ({ RunHandoff: () => null }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: vi.fn() }));
vi.mock("@/components/workflows/workflow-launch-catalog", () => ({
  ContinuationActions: ({
    binding,
    canRun,
    showStart,
  }: {
    binding: {
      active_run: { id: string } | null;
      latest_result: { id: string } | null;
      unscoped_active_run: unknown;
      unscoped_result: unknown;
    };
    canRun: boolean;
    showStart: boolean;
  }) => (
    <div data-testid="continuation" data-can-run={String(canRun)} data-start={String(showStart)}>
      {binding.active_run?.id ?? binding.latest_result?.id}
      {binding.unscoped_active_run || binding.unscoped_result ? "Cross-project leak" : null}
    </div>
  ),
}));
function milestoneRun(overrides: Partial<WorkflowRunRead> = {}): WorkflowRunRead {
  return {
    id: "run",
    workflow_id: "wf",
    workflow_version_id: null,
    mode: "real",
    status: "running",
    triggered_by: "chat",
    budget_limit: null,
    spent_cost: 0,
    cost_is_partial: false,
    deadline_at: null,
    paused_reason: null,
    error: null,
    output: null,
    root_run_id: "run",
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    can_cancel: false,
    started_at: null,
    ended_at: null,
    created_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

const project = { id: "project-1" } as Project;
const retryEntries = vi.fn();
const retryFlow = vi.fn();
const can = vi.fn((permission: string): boolean => permission === Perm.workflowsView);
function entries(items: unknown[] = []) {
  vi.mocked(useProjectWorkflowEntries).mockReturnValue({
    entries: new Map(items.map((item, index) => [String(index), item])),
    error: null,
    isLoading: false,
    retry: retryEntries,
  } as ReturnType<typeof useProjectWorkflowEntries>);
}
function flow(state: Partial<ReturnType<typeof useProjectFlowDetails>> = {}) {
  vi.mocked(useProjectFlowDetails).mockReturnValue({
    data: null,
    isLoading: false,
    error: null,
    refetch: retryFlow,
    ...state,
  } as ReturnType<typeof useProjectFlowDetails>);
}
function delivery(id: string, created: string, accepted: string): DeliverableVersion {
  return {
    id,
    version: id,
    kind: "brief",
    created_at: created,
    decisions: [
      {
        id,
        dimension: "overall",
        verdict: "accepted",
        created_at: accepted,
        note: "Signed",
        reviewer_user_id: "reviewer",
      },
    ],
    summary: null,
    source_message_id: null,
    reference_url: null,
    external_task_id: null,
    legacy_whole_node: false,
    input_versions: {},
  };
}
function node(deliverables: DeliverableVersion[], owner: string | null = "Maker"): FlowNode {
  return {
    id: "brief-node",
    key: "brief",
    required_inputs: [],
    required_outputs: ["brief"],
    conversation_id: null,
    revision: 1,
    owner_name: owner,
    deliverables,
  };
}
vi.mock("@/hooks/use-project-milestone-runs", () => ({ useProjectMilestoneRuns: vi.fn() }));
beforeEach(() => {
  vi.mocked(useProjectMilestoneRuns).mockReturnValue({
    runs: [],
    active: [],
    workflow: null,
    truncated: false,
    isLoading: false,
    error: null,
  });
  vi.clearAllMocks();
  vi.mocked(usePermissions).mockReturnValue({
    can,
    canAll: (...permissions) => permissions.every(can),
    scopeOf: () => "none",
    role: "",
    isAppAdmin: false,
    isLoaded: true,
    refetch: vi.fn<ReturnType<typeof usePermissions>["refetch"]>(),
    isLoading: false,
    error: null,
  });
  can.mockImplementation((permission: string) => permission === Perm.workflowsView);
  entries();
  flow();
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: null,
    isLoading: false,
    error: null,
  } as ReturnType<typeof useProjectWorkflow>);
});

it("opens the waiting child in this project's workspace and suppresses its parent row", () => {
  const root = {
    id: "root",
    root_run_id: "root",
    workflow_id: "entry",
    depth: 0,
    status: "running",
  };
  const child = {
    id: "qa",
    root_run_id: "root",
    workflow_id: "prototype",
    depth: 1,
    status: "waiting_approval",
  };
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: { name: "Game workflow", runs: [root, child] },
    isLoading: false,
    error: null,
  } as ReturnType<typeof useProjectWorkflow>);
  entries([
    { workflow: { id: "entry", name: "Game workflow" }, binding: { active_run: root } },
    { workflow: { id: "prototype", name: "02 Prototype" }, binding: { active_run: child } },
  ]);
  render(<ProjectProgressOverview project={{ ...project, can_use: true }} />);
  const work = within(screen.getByRole("region", { name: "Project work in progress" }));
  expect(work.getAllByRole("listitem")).toHaveLength(1);
  expect(work.getByRole("link", { name: "View approval" })).toHaveAttribute(
    "href",
    "/projects/project-1?tab=workflow&workflowView=current&workflowRun=qa",
  );
  expect(work.getByText("02 Prototype")).toBeVisible();
});
it("keeps ordinary project actions usable without inventing workflow data", () => {
  render(<ProjectProgressOverview project={project} />);
  expect(
    screen.getByText("No workflows are currently waiting or running in this project."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Open project conversations" })).toHaveAttribute(
    "href",
    "/projects/project-1?tab=chats",
  );
  expect(screen.getByRole("link", { name: "Files" })).toHaveAttribute(
    "href",
    "/projects/project-1?tab=files",
  );
  expect(screen.queryByText("Current milestone")).not.toBeInTheDocument();
});
it("does not query authorized workflow catalog without workflow visibility", () => {
  can.mockReturnValue(false);
  render(<ProjectProgressOverview project={project} />);
  expect(useProjectWorkflowEntries).toHaveBeenCalledWith("project-1", false);
});
it("puts pending approvals before background work and strips unscoped continuation data", () => {
  entries([
    {
      workflow: { id: "running", name: "Background work" },
      binding: {
        active_run: { id: "running", status: "running" },
        unscoped_active_run: { id: "private" },
      },
    },
    {
      workflow: { id: "approval", name: "QA approval" },
      binding: {
        active_run: { id: "approval", status: "waiting_approval" },
        latest_result: { id: "old" },
      },
    },
    {
      workflow: { id: "result", name: "Finished scope" },
      binding: {
        active_run: null,
        latest_result: { id: "done" },
        unscoped_result: { id: "private" },
      },
    },
  ]);
  can.mockReturnValue(true);
  render(<ProjectProgressOverview project={project} />);
  const work = within(screen.getByRole("region", { name: "Project work in progress" }));
  expect(work.getAllByRole("listitem")[0]).toHaveTextContent("QA approval");
  expect(work.getAllByTestId("continuation")[0]).toHaveAttribute("data-can-run", "true");
  const results = within(screen.getByRole("region", { name: "Recent workflow results" }));
  expect(
    results.getAllByTestId("continuation").every((item) => item.dataset.canRun === "false"),
  ).toBe(true);
  expect(screen.queryByText("Cross-project leak")).not.toBeInTheDocument();
});
it("shows loading and recoverable catalog failure without presenting empty work", () => {
  vi.mocked(useProjectWorkflowEntries).mockReturnValue({
    isLoading: true,
    error: null,
    entries: new Map(),
    retry: retryEntries,
  } as ReturnType<typeof useProjectWorkflowEntries>);
  const view = render(<ProjectProgressOverview project={project} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  vi.mocked(useProjectWorkflowEntries).mockReturnValue({
    isLoading: false,
    error: new Error("Catalog failed"),
    entries: new Map(),
    retry: retryEntries,
  } as ReturnType<typeof useProjectWorkflowEntries>);
  view.rerender(<ProjectProgressOverview project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Catalog failed");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retryEntries).toHaveBeenCalledOnce();
});
it("keeps milestone loading and failure distinct and lets the member retry", () => {
  flow({ isLoading: true });
  const view = render(<ProjectProgressOverview project={project} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  flow({ error: new Error("Flow failed") });
  view.rerender(<ProjectProgressOverview project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Flow failed");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(retryFlow).toHaveBeenCalledOnce();
});
it("uses acceptance time to select the latest signed delivery, independently of creation time", () => {
  const olderCreated = delivery("newly-signed", "2026-12-01T00:00:00Z", "2026-12-09T00:00:00Z");
  const newerCreated = delivery("earlier-signed", "2026-12-08T00:00:00Z", "2026-12-08T00:00:00Z");
  flow({
    data: { nodes: [node([olderCreated, newerCreated])] } as NonNullable<
      ReturnType<typeof useProjectFlowDetails>["data"]
    >,
  });
  render(<ProjectProgressOverview project={project} />);
  expect(screen.getByText("Owner · Maker")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Latest accepted delivery · newly-signed" }),
  ).toHaveAttribute("href", "/projects/project-1?tab=production&node=brief&version=newly-signed");
});
it("shows an unfinished milestone without an owner or a fabricated signed version", () => {
  flow({
    data: { nodes: [node([], null)] } as NonNullable<
      ReturnType<typeof useProjectFlowDetails>["data"]
    >,
  });
  render(<ProjectProgressOverview project={project} />);
  expect(screen.getByRole("heading", { name: "Current milestone" })).toBeVisible();
  expect(screen.queryByText(/Owner ·/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Latest accepted delivery/)).not.toBeInTheDocument();
});

it("keeps the actual waiting execution dominant when an older milestone model also exists", () => {
  entries([
    {
      workflow: { id: "approval", name: "QA approval" },
      binding: { active_run: { id: "approval", status: "waiting_approval" } },
    },
  ]);
  flow({
    data: { nodes: [node([], "Maker")] } as NonNullable<
      ReturnType<typeof useProjectFlowDetails>["data"]
    >,
  });
  render(<ProjectProgressOverview project={project} />);
  expect(screen.getByText("QA approval")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Current milestone" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Milestones" })).toHaveAttribute(
    "href",
    "/projects/project-1?tab=production",
  );
});

it("orders signed deliveries by their required signoff dimension rather than an unrelated later review", () => {
  const older = delivery("older-overall", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");
  older.decisions.push({
    verdict: "accepted",
    note: "Independent art review",
    reviewer_user_id: "art-reviewer",
    id: "art-review",
    dimension: "art",
    created_at: "2026-12-10T00:00:00Z",
  });
  const latest = delivery("latest-overall", "2026-12-08T00:00:00Z", "2026-12-08T00:00:00Z");
  flow({
    data: { nodes: [node([older, latest])] } as NonNullable<
      ReturnType<typeof useProjectFlowDetails>["data"]
    >,
  });
  render(<ProjectProgressOverview project={project} />);
  expect(
    screen.getByRole("link", { name: "Latest accepted delivery · latest-overall" }),
  ).toHaveAttribute("href", "/projects/project-1?tab=production&node=brief&version=latest-overall");
  expect(
    screen.queryByRole("link", { name: "Latest accepted delivery · older-overall" }),
  ).not.toBeInTheDocument();
});

it("offers the in-flight milestone run even when the project has no resource entrypoint", () => {
  vi.mocked(useProjectMilestoneRuns).mockReturnValue({
    runs: [milestoneRun({ id: "milestone-run", workflow_id: "review" })],
    active: [milestoneRun({ id: "milestone-run", workflow_id: "review" })],
    workflow: {
      id: "review",
      name: "Milestone review",
      can_start: false,
      run_ids: ["milestone-run"],
    },
    isLoading: false,
    error: null,
    truncated: false,
  } as ReturnType<typeof useProjectMilestoneRuns>);
  render(<ProjectProgressOverview project={{ ...project, can_use: true }} />);
  expect(screen.getByText("Milestone review")).toBeVisible();
  expect(screen.getByRole("link", { name: "View this run" })).toHaveAttribute(
    "href",
    "/workflows/review/runs/milestone-run",
  );
  expect(
    screen.queryByText("This project has no workflows waiting or running."),
  ).not.toBeInTheDocument();
});

it("retries the project journey independently when its loader refuses", () => {
  const refetch = vi.fn();
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: null,
    isLoading: false,
    error: new Error("Journey unavailable"),
    refetch,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectProgressOverview project={{ ...project, can_use: true }} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Journey unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(retryEntries).not.toHaveBeenCalled();
});

it("lists a milestone execution only once when the resource catalog contains that same run", () => {
  const run = milestoneRun({ id: "shared-run", workflow_id: "review" });
  entries([{ workflow: { id: "review", name: "Shared review" }, binding: { active_run: run } }]);
  vi.mocked(useProjectMilestoneRuns).mockReturnValue({
    runs: [run],
    active: [run],
    workflow: { id: "review", name: "Milestone duplicate", can_start: false, run_ids: [run.id] },
    isLoading: false,
    error: null,
    truncated: false,
  });
  render(<ProjectProgressOverview project={{ ...project, can_use: true }} />);
  const work = within(screen.getByRole("region", { name: "Project work in progress" }));
  expect(work.getAllByRole("listitem")).toHaveLength(1);
  expect(work.getByText("Shared review")).toBeVisible();
  expect(work.queryByText("Milestone duplicate")).not.toBeInTheDocument();
});
