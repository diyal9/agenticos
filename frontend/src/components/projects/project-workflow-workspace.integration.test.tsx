import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { useProjectResources } from "@/hooks/use-project-resources";
import type { Project } from "@/types/projects";
import { ProjectWorkflowWorkspace } from "./project-workflow-workspace";

vi.mock("@/hooks/use-project-workflow", () => ({ useProjectWorkflow: vi.fn() }));
vi.mock("@/hooks/use-project-resources", () => ({ useProjectResources: vi.fn() }));
vi.mock("@/hooks/use-project-flow", () => ({
  useProjectFlowDetails: () => ({ data: null, isLoading: false, error: null }),
}));
vi.mock("./project-native-run-view", () => ({
  ProjectNativeRunView: ({ runId }: { runId: string }) => (
    <div>
      <p>Execution {runId}</p>
      <p>Results {runId} note true</p>
      <a
        href={
          "/workflows/" +
          (runs.find((run) => run.id === runId)?.workflow_id ?? "unknown") +
          "/runs/" +
          runId
        }
      >
        Open run details
      </a>
    </div>
  ),
}));
const project = { id: "project-1", can_use: true } as Project;
const runs = [
  {
    id: "child-2",
    root_run_id: "root-1",
    workflow_id: "stage-02",
    status: "waiting_approval",
    depth: 1,
    created_at: "2026-12-09T12:02:00Z",
  },
  {
    id: "child-1",
    root_run_id: "root-1",
    workflow_id: "stage-01",
    status: "succeeded",
    depth: 1,
    created_at: "2026-12-09T12:01:00Z",
  },
  {
    id: "child-waiting-earlier",
    root_run_id: "root-1",
    workflow_id: "stage-02",
    status: "waiting_approval",
    depth: 1,
    created_at: "2026-12-09T12:00:59Z",
  },
  {
    id: "root-1",
    root_run_id: "root-1",
    workflow_id: "main",
    status: "running",
    depth: 0,
    created_at: "2026-12-09T12:00:00Z",
  },
  {
    id: "root-old",
    root_run_id: "root-old",
    workflow_id: "main",
    status: "succeeded",
    depth: 0,
    created_at: "2026-12-08T12:00:00Z",
  },
];
const start = { mutate: vi.fn(), isPending: false, error: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: {
      id: "main",
      name: "Game development",
      can_start: true,
      supports_brief_form: true,
      run_ids: ["root-1"],
      runs,
      truncated: false,
    },
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  vi.mocked(useProjectResources).mockReturnValue({
    data: {
      items: [
        { kind: "workflow", resource_id: "main", name: "Game development" },
        { kind: "workflow", resource_id: "stage-01", name: "01 Scope" },
        { kind: "workflow", resource_id: "stage-02", name: "02 Prototype" },
      ],
    },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useProjectResources>);
});

it("opens the requested child and its own outputs even when a newer child is waiting", () => {
  render(<ProjectWorkflowWorkspace project={project} linkedRunId="child-waiting-earlier" />);
  expect(screen.getByText("Execution child-waiting-earlier")).toBeVisible();
  expect(screen.getByText("Results child-waiting-earlier note true")).toBeVisible();
});

it("starts the bound main from project brief and keeps execution and approvals on the selected child", async () => {
  const user = userEvent.setup();
  render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Execution child-2")).toBeVisible();
  expect(screen.getByText("Results child-2 note true")).toBeVisible();
  expect(screen.queryByText("Execution root-old")).not.toBeInTheDocument();
  await user.click(
    within(screen.getByRole("complementary", { name: "Linked stages" })).getByRole("button", {
      name: /^01 Scope/,
    }),
  );
  expect(screen.getByText("Execution child-1")).toBeVisible();
  expect(screen.getByText("Results child-1 note true")).toBeVisible();
  await user.click(
    within(screen.getByRole("complementary", { name: "Linked stages" })).getByRole("button", {
      name: /^Game development/,
    }),
  );
  expect(screen.getByText("Execution root-1")).toBeVisible();
  await user.click(
    within(screen.getByRole("complementary", { name: "Linked stages" })).getByRole("button", {
      name: /^02 Prototype/,
    }),
  );
  expect(screen.getByText("Execution child-2")).toBeVisible();
  expect(screen.getByText("Results child-2 note true")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: /Game idea/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Start a new round" }));
  await user.type(screen.getByRole("textbox", { name: /Game idea/ }), "  Ball duel  ");
  await user.type(screen.getByRole("textbox", { name: /Reference/ }), "  initial notes  ");
  await user.click(screen.getByRole("button", { name: /Start workflow/ }));
  expect(start.mutate).toHaveBeenCalledWith(
    { brief: "Ball duel", reference: "initial notes" },
    expect.objectContaining({ onSuccess: expect.any(Function) }),
  );
});

it("selects the latest project round and follows a newly started round to its waiting child", async () => {
  const user = userEvent.setup();
  const view = render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Execution child-2")).toBeVisible();
  await user.selectOptions(screen.getByRole("combobox", { name: "Project run" }), "root-old");
  expect(screen.getByText("Execution root-old")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Start a new round" }));
  await user.type(screen.getByRole("textbox", { name: /Game idea/ }), "Another round");
  await user.click(screen.getByRole("button", { name: "Start workflow" }));
  const startCall = start.mutate.mock.calls[0];
  if (!startCall) throw new Error("Project workflow was not started");
  const onSuccess = startCall[1].onSuccess as (run: { id: string }) => void;
  onSuccess({ id: "root-new" });
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: {
      id: "main",
      name: "Game development",
      can_start: true,
      supports_brief_form: true,
      run_ids: ["root-new", "root-1", "root-old"],
      runs: [
        {
          id: "child-new",
          root_run_id: "root-new",
          workflow_id: "stage-01",
          status: "waiting_approval",
          depth: 1,
          created_at: "2026-12-09T12:04:00Z",
        },
        {
          id: "root-new",
          root_run_id: "root-new",
          workflow_id: "main",
          status: "running",
          depth: 0,
          created_at: "2026-12-09T12:03:00Z",
        },
        ...runs,
      ],
      truncated: false,
    },
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Execution child-new")).toBeVisible();
  expect(screen.getByText("Results child-new note true")).toBeVisible();
});

it.each([false, true])(
  "keeps run history visible and offers only authorized typed start: %s",
  (canStart) => {
    vi.mocked(useProjectWorkflow).mockReturnValue({
      data: {
        id: "main",
        name: "Game development",
        can_start: canStart,
        supports_brief_form: false,
        run_ids: ["root-1"],
        runs,
        truncated: false,
      },
      isLoading: false,
      error: null,
      start,
    } as unknown as ReturnType<typeof useProjectWorkflow>);
    render(<ProjectWorkflowWorkspace project={project} />);
    expect(screen.getByText("Execution child-2")).toBeVisible();
    expect(screen.queryByRole("textbox", { name: /Game idea/ })).not.toBeInTheDocument();
    const link = screen.queryByRole("link", { name: "Start workflow" });
    if (canStart) {
      expect(link).toHaveAttribute(
        "href",
        "/workflows/main/runs?start=published&project=project-1",
      );
    } else {
      expect(link).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start workflow" })).not.toBeInTheDocument();
    }
  },
);

it.each(["workspace", "resources"])(
  "shows loading and failure instead of stale results when the %s cannot be read",
  (source) => {
    function setRequest(isLoading: boolean, error: Error | null) {
      if (source === "workspace") {
        vi.mocked(useProjectWorkflow).mockReturnValue({
          data: undefined,
          isLoading,
          error,
          start,
        } as unknown as ReturnType<typeof useProjectWorkflow>);
      } else {
        vi.mocked(useProjectResources).mockReturnValue({
          data: undefined,
          isLoading,
          error,
        } as unknown as ReturnType<typeof useProjectResources>);
      }
    }
    setRequest(true, null);
    const view = render(<ProjectWorkflowWorkspace project={project} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
    expect(screen.queryByText("Execution child-2")).not.toBeInTheDocument();

    setRequest(false, new Error("The project workflow could not be read."));
    view.rerender(<ProjectWorkflowWorkspace project={project} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The project workflow could not be read.");
    expect(screen.queryByText("Execution child-2")).not.toBeInTheDocument();
  },
);

it("keeps a failed first start in its form without inventing a selectable round", async () => {
  vi.mocked(useProjectResources).mockReturnValue({
    data: undefined,
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useProjectResources>);
  function setStart(isPending: boolean, error: Error | null) {
    vi.mocked(useProjectWorkflow).mockReturnValue({
      data: {
        id: "main",
        name: "Game development",
        can_start: true,
        supports_brief_form: true,
        run_ids: [],
        runs: [],
        truncated: false,
      },
      isLoading: false,
      error: null,
      start: { ...start, isPending, error },
    } as unknown as ReturnType<typeof useProjectWorkflow>);
  }
  setStart(true, null);
  const view = render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("button", { name: "Game development" })).toBeDisabled();
  expect(screen.queryByRole("combobox", { name: "Project run" })).not.toBeInTheDocument();
  expect(
    screen.getAllByText("Start a round to see its steps, outputs and approvals."),
  ).toHaveLength(1);
  await userEvent.type(screen.getByRole("textbox", { name: /Game idea/ }), "A second attempt");
  expect(screen.getByRole("button", { name: "Start workflow" })).toBeDisabled();

  setStart(false, new Error("Could not start the workflow."));
  view.rerender(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Could not start the workflow.");
  expect(screen.getByRole("button", { name: "Start workflow" })).toBeEnabled();
  expect(screen.queryByRole("combobox", { name: "Project run" })).not.toBeInTheDocument();
});

it("shows a readable short ID for unlinked stages and stops history at a missing predecessor", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: {
      id: "main",
      name: "Game development",
      can_start: true,
      supports_brief_form: true,
      run_ids: ["root-1"],
      runs: [
        {
          id: "root-1",
          root_run_id: "root-1",
          retry_of_run_id: "root-not-visible",
          workflow_id: "main",
          status: "running",
          depth: 0,
          created_at: "2026-12-09T12:00:00Z",
        },
        { ...runs[0], id: "unlinked-123", workflow_id: "not-in-project-resources" },
      ],
      truncated: true,
    },
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowWorkspace project={project} />);

  expect(screen.getByText("Execution unlinked-123")).toBeVisible();
  expect(screen.queryByText("Previous run")).not.toBeInTheDocument();
  expect(screen.queryByText("root-not-visible")).not.toBeInTheDocument();
});

it("shows the project resource route when no workflow is bound", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: null,
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByRole("link", { name: "Set up workflow" })).toHaveAttribute(
    "href",
    "/projects/project-1?tab=resources",
  );
});

it("links an earlier completed stage as history without claiming reuse or showing its approvals as current", () => {
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: {
      id: "main",
      name: "Game development",
      can_start: true,
      supports_brief_form: true,
      run_ids: ["root-retry", "root-prior"],
      runs: [
        {
          id: "current-02",
          root_run_id: "root-retry",
          workflow_id: "stage-02",
          status: "waiting_approval",
          depth: 1,
          created_at: "2026-12-09T13:02:00Z",
        },
        {
          id: "root-retry",
          root_run_id: "root-retry",
          retry_of_run_id: "root-prior",
          workflow_id: "main",
          status: "running",
          depth: 0,
          created_at: "2026-12-09T13:00:00Z",
        },
        {
          id: "old-02",
          root_run_id: "root-prior",
          workflow_id: "stage-02",
          status: "succeeded",
          depth: 1,
          created_at: "2026-12-09T12:02:00Z",
        },
        {
          id: "old-01",
          root_run_id: "root-prior",
          workflow_id: "stage-01",
          status: "succeeded",
          depth: 1,
          created_at: "2026-12-09T12:01:00Z",
        },
        {
          id: "root-prior",
          root_run_id: "root-prior",
          retry_of_run_id: null,
          workflow_id: "main",
          status: "failed",
          depth: 0,
          created_at: "2026-12-09T12:00:00Z",
        },
      ],
      truncated: false,
    },
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowWorkspace project={project} />);
  const stages = within(screen.getByRole("complementary", { name: "Linked stages" }));
  expect(stages.getByRole("link", { name: /01 Scope Previous run/ })).toHaveAttribute(
    "href",
    "/workflows/stage-01/runs/old-01",
  );
  expect(stages.queryByRole("button", { name: /01 Scope/ })).not.toBeInTheDocument();
  expect(stages.getByRole("button", { name: /^02 Prototype/ })).toBeVisible();
  expect(stages.queryByText("Reused")).not.toBeInTheDocument();
  expect(stages.getAllByText("Previous run")).toHaveLength(1);
  expect(screen.getByText("Execution current-02")).toBeVisible();
  expect(screen.getByText("Results current-02 note true")).toBeVisible();
  expect(screen.queryByText("Results old-01 note true")).not.toBeInTheDocument();
});

it("prioritizes an approval over a deeper running descendant and returns to current work after cancelling a new round", async () => {
  const current = vi.mocked(useProjectWorkflow).getMockImplementation()!("project-1");
  vi.mocked(useProjectWorkflow).mockReturnValue({
    ...current,
    data: {
      ...current.data,
      runs: [
        {
          ...runs[0],
          id: "running-grandchild",
          workflow_id: "background",
          depth: 2,
          status: "running",
        },
        ...runs,
      ],
    },
  } as ReturnType<typeof useProjectWorkflow>);
  const user = userEvent.setup();
  render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Execution child-2")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open run details" })).toHaveAttribute(
    "href",
    "/workflows/stage-02/runs/child-2",
  );
  await user.click(screen.getByRole("button", { name: "Start a new round" }));
  expect(screen.getByRole("textbox", { name: /Game idea/ })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel new round" }));
  expect(screen.queryByRole("textbox", { name: /Game idea/ })).not.toBeInTheDocument();
  expect(screen.getByText("Results child-2 note true")).toBeVisible();
});

it("opens the deepest most recent completed stage when the selected round has no active work", () => {
  const completed = runs
    .filter((run) => run.root_run_id === "root-1")
    .map((run) => ({
      ...run,
      status: "succeeded",
    }));
  vi.mocked(useProjectWorkflow).mockReturnValue({
    data: {
      id: "main",
      name: "Game development",
      can_start: true,
      supports_brief_form: true,
      run_ids: ["root-1"],
      runs: completed,
      truncated: false,
    },
    isLoading: false,
    error: null,
    start,
  } as unknown as ReturnType<typeof useProjectWorkflow>);
  render(<ProjectWorkflowWorkspace project={project} />);
  expect(screen.getByText("Execution child-2")).toBeVisible();
  expect(screen.getByText("Results child-2 note true")).toBeVisible();
  expect(screen.queryByText("Execution root-1")).not.toBeInTheDocument();
});
