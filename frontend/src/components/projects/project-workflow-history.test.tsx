import type { WorkflowRunRead } from "@/lib/workflows/types";
import { useProjectMilestoneRuns } from "@/hooks/use-project-milestone-runs";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import type { Project } from "@/types/projects";
import { ProjectWorkflowHistory } from "./project-workflow-history";

vi.mock("@/hooks/use-project-workflow", () => ({ useProjectWorkflow: vi.fn() }));
vi.mock("./project-workflow-runs", () => ({
  ProjectWorkflowRuns: () => <div>App tasks and other workflows</div>,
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

const project = { id: "project-1", can_use: true } as Project;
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
  vi.mocked(useProjectWorkflow).mockReturnValue({
    isLoading: false,
    error: null,
    data: {
      runs: [
        {
          id: "old-root",
          root_run_id: "old-root",
          workflow_id: "main",
          created_at: "2026-12-08T12:00:00Z",
          status: "succeeded",
        },
        {
          id: "new-root",
          root_run_id: "new-root",
          workflow_id: "main",
          created_at: "2026-12-09T12:00:00Z",
          status: "waiting_approval",
        },
        {
          id: "child",
          root_run_id: "new-root",
          workflow_id: "stage",
          created_at: "2026-12-09T12:01:00Z",
          status: "waiting_approval",
        },
      ],
    },
  } as ReturnType<typeof useProjectWorkflow>);
});
it("retains each project round as a direct link with status and date", () => {
  render(<ProjectWorkflowHistory project={project} />);
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(2);
  expect(links[0]).toHaveAttribute("href", "/workflows/main/runs/old-root");
  expect(links[1]).toHaveAttribute("href", "/workflows/main/runs/new-root");
  expect(screen.getByText("App tasks and other workflows")).toBeVisible();
});
it("does not request the dedicated project workspace for a view-only member", () => {
  render(<ProjectWorkflowHistory project={{ ...project, can_use: false }} />);
  expect(useProjectWorkflow).toHaveBeenCalledWith("project-1", { enabled: false, watch: false });
  expect(screen.queryAllByRole("link")).toHaveLength(0);
});
it("shows request failure without substituting an empty history", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    error: new Error("History unavailable"),
    isLoading: false,
  } as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("History unavailable");
});

it("discloses a truncated project history and links to the source workflow history", () => {
  const current = vi.mocked(useProjectWorkflow).getMockImplementation()!("project-1");
  vi.mocked(useProjectWorkflow).mockReturnValue({
    ...current,
    data: { ...current.data, id: "main", truncated: true },
  } as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(
    screen.getByRole("link", { name: "Older records are available in workflow history" }),
  ).toHaveAttribute("href", "/workflows/main/runs");
});

it("uses a single empty state when the project has no native rounds", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    isLoading: false,
    error: null,
    data: null,
  } as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(screen.queryByRole("region", { name: "Project rounds" })).not.toBeInTheDocument();
  expect(screen.getByText("App tasks and other workflows")).toBeVisible();
});

it("keeps loading history visible until the real rounds are available", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    isLoading: true,
    error: null,
    data: undefined,
  } as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  expect(screen.queryAllByRole("link")).toHaveLength(0);
});

it("includes an authorized milestone run even without a project entrypoint", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: null,
    isLoading: false,
    error: null,
  } as ReturnType<typeof useProjectWorkflow>);
  vi.mocked(useProjectMilestoneRuns).mockReturnValue({
    runs: [milestoneRun({ id: "milestone-run", workflow_id: "review", status: "succeeded" })],
    active: [],
    workflow: { id: "review", name: "Review", can_start: false, run_ids: ["milestone-run"] },
    truncated: false,
    isLoading: false,
    error: null,
  } as ReturnType<typeof useProjectMilestoneRuns>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(screen.getByRole("link", { name: /Review/ })).toHaveAttribute(
    "href",
    "/workflows/review/runs/milestone-run?tab=output",
  );
});

it("omits the milestone heading when its only run already appears in project rounds", () => {
  vi.mocked(useProjectMilestoneRuns).mockReturnValue({
    runs: [milestoneRun({ id: "old-root", workflow_id: "main", status: "succeeded" })],
    active: [],
    workflow: { id: "main", name: "Main", can_start: false, run_ids: ["old-root"] },
    truncated: false,
    isLoading: false,
    error: null,
  } as ReturnType<typeof useProjectMilestoneRuns>);
  render(<ProjectWorkflowHistory project={project} />);
  expect(screen.queryByRole("region", { name: "Milestones" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("link")).toHaveLength(2);
});
