import { qk } from "@/lib/query-keys";
import { ApiError } from "@/lib/api-error";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useProjectFlowDetails } from "@/hooks/use-project-flow";
import type { ProjectFlow } from "@/lib/project-flow-api";
import { projectFlowApi } from "@/lib/project-flow-api";
import { getWorkflowRun } from "@/lib/workflows/runs-api";
import type { WorkflowRunRead } from "@/lib/workflows/types";
import { useProjectMilestoneRuns } from "./use-project-milestone-runs";

vi.mock("@/hooks/use-project-flow", () => ({ useProjectFlowDetails: vi.fn() }));
vi.mock("@/lib/project-flow-api", () => ({ projectFlowApi: { milestoneWorkflow: vi.fn() } }));
vi.mock("@/lib/workflows/runs-api", () => ({ getWorkflowRun: vi.fn() }));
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

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
let flowData: ProjectFlow;
function useFlowMock(projectId: string, enabled = true) {
  return useQuery<ProjectFlow | null>({
    queryKey: ["test-flow", projectId],
    queryFn: async () => flowData,
    initialData: flowData,
    enabled,
    staleTime: Infinity,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  flowData = {
    id: "flow",
    project_id: "project",
    template_key: "test",
    template_version: 1,
    nodes: [
      {
        id: "node",
        key: "production",
        required_inputs: [],
        required_outputs: [],
        conversation_id: null,
        revision: 0,
        deliverables: [],
      },
    ],
  };
  vi.mocked(useProjectFlowDetails).mockImplementation(useFlowMock);
});
it("keeps readable project runs when another run is denied and excludes mismatched workflow data", async () => {
  vi.mocked(projectFlowApi.milestoneWorkflow).mockResolvedValue({
    id: "wf",
    name: "Review",
    can_start: false,
    run_ids: ["ok", "denied", "other", "ok"],
  });
  vi.mocked(getWorkflowRun).mockImplementation(async (id) => {
    if (id === "denied") throw new Error("Access refused");
    return milestoneRun({ id, workflow_id: id === "other" ? "other-workflow" : "wf" });
  });
  const { result } = renderHook(() => useProjectMilestoneRuns("project", true), { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.runs.map((run) => run.id)).toEqual(["ok"]);
  expect(result.current.active).toHaveLength(1);
  expect(result.current.error).toBeInstanceOf(Error);
  expect(getWorkflowRun).toHaveBeenCalledTimes(3);
});
it("avoids milestone lookup for a project with no production node", async () => {
  flowData = { ...flowData, nodes: [] };
  const { result } = renderHook(() => useProjectMilestoneRuns("ordinary", true), { wrapper });
  expect(result.current.runs).toEqual([]);
  expect(projectFlowApi.milestoneWorkflow).not.toHaveBeenCalled();
});
it("does not look up bindings for a view-only member", () => {
  renderHook(() => useProjectMilestoneRuns("project", false), { wrapper });
  expect(projectFlowApi.milestoneWorkflow).not.toHaveBeenCalled();
  expect(useProjectFlowDetails).toHaveBeenCalledWith("project", false);
});

it.each(["run", "binding"])(
  "removes cached data after successful lookup is followed by a denied %s refresh",
  async (scope) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function cachedWrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }
    vi.mocked(projectFlowApi.milestoneWorkflow).mockResolvedValue({
      id: "wf",
      name: "Review",
      can_start: false,
      run_ids: ["ok"],
    });
    vi.mocked(getWorkflowRun).mockResolvedValue(milestoneRun({ id: "ok" }));
    const { result } = renderHook(() => useProjectMilestoneRuns("project", true), {
      wrapper: cachedWrapper,
    });
    await waitFor(() => expect(result.current.runs).toHaveLength(1));
    const refusal = new ApiError(403, "Access refused");
    if (scope === "run") vi.mocked(getWorkflowRun).mockRejectedValue(refusal);
    else vi.mocked(projectFlowApi.milestoneWorkflow).mockRejectedValue(refusal);
    await act(async () => {
      await client.invalidateQueries({
        queryKey:
          scope === "run"
            ? qk.workflows.run("ok")
            : qk.projects.milestoneWorkflow("project", "production"),
      });
    });
    await waitFor(() => expect(result.current.error).toBe(refusal));
    expect(result.current.runs).toEqual([]);
    expect(result.current.active).toEqual([]);
    if (scope === "binding") expect(result.current.workflow).toBeNull();
  },
);

it("orders authorized milestone history newest first and keeps only unfinished runs active", async () => {
  vi.mocked(projectFlowApi.milestoneWorkflow).mockResolvedValue({
    id: "wf",
    name: "Review",
    can_start: false,
    run_ids: ["older", "newer", "active"],
  });
  vi.mocked(getWorkflowRun).mockImplementation(async (id) =>
    milestoneRun({
      id,
      status: id === "active" ? "running" : "succeeded",
      created_at: id === "older" ? "2026-12-01T00:00:00Z" : "2026-12-10T00:00:00Z",
    }),
  );
  const { result } = renderHook(() => useProjectMilestoneRuns("project", true), { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.runs.map((run) => run.id)).toEqual(["newer", "active", "older"]);
  expect(result.current.active.map((run) => run.id)).toEqual(["active"]);
  expect(result.current.error).toBeUndefined();
});
