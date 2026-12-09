import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import * as api from "@/lib/workflows/runs-api";
import type { WorkflowRunRead } from "@/lib/workflows/types";
import { graph, node } from "@/components/workflows/validation/fixtures";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { qk } from "@/lib/query-keys";
import { useNodeDebugRun } from "./use-node-debug-run";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

vi.mock("@/lib/workflows/runs-api", () => ({
  getWorkflowRun: vi.fn(),
  getWorkflowRunGraph: vi.fn(),
  listWorkflowRunNodes: vi.fn(),
  cancelWorkflowRun: vi.fn(),
}));

const snapshot = graph({ entry: "target", nodes: [node("target", "code.python.simple")] });
const run: WorkflowRunRead = {
  id: "r",
  workflow_id: "wf",
  workflow_version_id: null,
  mode: "test",
  status: "succeeded",
  triggered_by: "manual",
  budget_limit: null,
  spent_cost: 0,
  cost_is_partial: false,
  deadline_at: null,
  paused_reason: null,
  error: null,
  output: null,
  root_run_id: "r",
  causation_run_id: null,
  retry_of_run_id: null,
  depth: 0,
  tested_step: { node_id: "target", label: "Target", definition_id: "code.python.simple" },
  can_cancel: true,
  started_at: null,
  ended_at: null,
  created_at: "2026-12-09T00:00:00Z",
};
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 300000 } },
  });
  onTestFinished(() => client.clear());
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}
beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({
    isAuthenticated: true,
    sessionOwnerId: "owner",
    sessionGeneration: 0,
    user: null,
  });
  useOrgStore.setState({ activeOrgId: "org" });
  vi.mocked(api.getWorkflowRun).mockResolvedValue(run);
  vi.mocked(api.getWorkflowRunGraph).mockResolvedValue(snapshot);
  vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.cancelWorkflowRun).mockResolvedValue({ ...run, status: "cancelled" });
});

it("requires a fresh authorized read on every inspector mount, ignoring the shared run cache", async () => {
  const { client, wrapper } = setup();
  client.setQueryData(qk.workflows.run("r"), run);
  let finish!: (value: WorkflowRunRead) => void;
  vi.mocked(api.getWorkflowRun).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const first = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper });
  expect(first.result.current.run).toBeNull();
  expect(api.getWorkflowRunGraph).not.toHaveBeenCalled();
  await act(async () => finish(run));
  await waitFor(() => expect(first.result.current.run?.id).toBe("r"));
  first.unmount();
  const second = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper });
  expect(second.result.current.run).toBeNull();
  expect(api.getWorkflowRun).toHaveBeenCalledTimes(2);
  await act(async () => finish(run));
  await waitFor(() => expect(second.result.current.graph).toEqual(snapshot));
});

it.each([401, 403, 404])(
  "never reads execution content when metadata is refused (%s)",
  async (status) => {
    vi.mocked(api.getWorkflowRun).mockRejectedValue(new ApiError(status, "Denied"));
    const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), {
      wrapper: setup().wrapper,
    });
    await waitFor(() => expect(hook.result.current.refused).toBe(true));
    expect(hook.result.current.run).toBeNull();
    expect(hook.result.current.nodes).toEqual([]);
    expect(api.getWorkflowRunGraph).not.toHaveBeenCalled();
    expect(api.listWorkflowRunNodes).not.toHaveBeenCalled();
  },
);

it.each([
  { ...run, workflow_id: "foreign" },
  { ...run, tested_step: null },
  {
    ...run,
    tested_step: { node_id: "other", label: "Other", definition_id: "code.python.simple" },
  },
])("refuses a restored pointer whose workflow or target does not match", async (metadata) => {
  vi.mocked(api.getWorkflowRun).mockResolvedValue(metadata);
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.refused).toBe(true));
  expect(api.getWorkflowRunGraph).not.toHaveBeenCalled();
});

it.each([
  graph({ entry: "other", nodes: [node("other", "core.output")] }),
  { ...snapshot, entry_node_id: "other" },
  { ...snapshot, nodes: [...snapshot.nodes, node("other", "core.output")] },
])("validates the snapshot before reading nodes", async (value) => {
  vi.mocked(api.getWorkflowRunGraph).mockResolvedValue(value);
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.refused).toBe(true));
  expect(api.listWorkflowRunNodes).not.toHaveBeenCalled();
});

it("permits a complete-run observed output but still requires the target in its graph", async () => {
  vi.mocked(api.getWorkflowRun).mockResolvedValue({ ...run, tested_step: null, status: "failed" });
  vi.mocked(api.getWorkflowRunGraph).mockResolvedValue({
    ...snapshot,
    nodes: [...snapshot.nodes, node("other", "core.output")],
  });
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target", { requireStep: false }), {
    wrapper: setup().wrapper,
  });
  await waitFor(() => expect(hook.result.current.run?.status).toBe("failed"));
});

it("hides previous execution content after a refused refresh and recovers after an explicit retry", async () => {
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.run).not.toBeNull());
  vi.mocked(api.getWorkflowRun).mockRejectedValue(new ApiError(403, "Revoked"));
  await act(async () => {
    await hook.result.current.refetch();
  });
  await waitFor(() => expect(hook.result.current.run).toBeNull());
  expect(hook.result.current.graph).toBeNull();
  vi.mocked(api.getWorkflowRun).mockResolvedValue(run);
  await act(async () => {
    await hook.result.current.refetch();
  });
  await waitFor(() => expect(hook.result.current.run?.id).toBe("r"));
});

it("keeps a late response and cancellation from crossing an organization boundary", async () => {
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.run).not.toBeNull());
  const oldCancel = hook.result.current.cancel.mutateAsync;
  const oldRefetch = hook.result.current.refetch;
  let finish!: (value: WorkflowRunRead) => void;
  vi.mocked(api.getWorkflowRun).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  act(() => useOrgStore.setState({ activeOrgId: "other" }));
  expect(hook.result.current.run).toBeNull();
  await act(async () => {
    await oldRefetch();
  });
  await expect(oldCancel()).rejects.toBeInstanceOf(ApiError);
  expect(api.cancelWorkflowRun).not.toHaveBeenCalled();
  await act(async () => finish({ ...run, workflow_id: "foreign" }));
  await waitFor(() => expect(hook.result.current.refused).toBe(true));
});

it("cancels an authorized live run once and refreshes its node output", async () => {
  vi.mocked(api.getWorkflowRun).mockResolvedValue({ ...run, status: "running" });
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.run?.status).toBe("running"));
  await act(async () => {
    await hook.result.current.cancel.mutateAsync();
  });
  await waitFor(() => expect(hook.result.current.run?.status).toBe("cancelled"));
  expect(api.cancelWorkflowRun).toHaveBeenCalledOnce();
});

it("does not fetch or cancel when signed out", async () => {
  useAuthStore.setState({ isAuthenticated: false, sessionOwnerId: null });
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await act(async () => {
    await hook.result.current.refetch();
  });
  await expect(hook.result.current.cancel.mutateAsync()).rejects.toBeInstanceOf(ApiError);
  expect(api.getWorkflowRun).not.toHaveBeenCalled();
});

it("does not cancel before metadata and graph authorization have completed", async () => {
  vi.mocked(api.getWorkflowRun).mockImplementation(() => new Promise(() => {}));
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await expect(hook.result.current.cancel.mutateAsync()).rejects.toBeInstanceOf(ApiError);
  expect(api.cancelWorkflowRun).not.toHaveBeenCalled();
});

it("does not publish a late cancellation response into a different session", async () => {
  const { client, wrapper } = setup();
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper });
  await waitFor(() => expect(hook.result.current.run).not.toBeNull());
  let finish!: (value: WorkflowRunRead) => void;
  vi.mocked(api.cancelWorkflowRun).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  let cancellation!: Promise<WorkflowRunRead>;
  act(() => {
    cancellation = hook.result.current.cancel.mutateAsync();
  });
  await waitFor(() => expect(api.cancelWorkflowRun).toHaveBeenCalledOnce());
  act(() => useAuthStore.setState({ sessionGeneration: 1 }));
  const write = vi.spyOn(client, "setQueryData");
  await act(async () => {
    finish({ ...run, status: "cancelled" });
    await cancellation;
  });
  expect(write).not.toHaveBeenCalled();
});

it("does not fetch nodes on a failed snapshot retry", async () => {
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper: setup().wrapper });
  await waitFor(() => expect(hook.result.current.run).not.toBeNull());
  vi.mocked(api.listWorkflowRunNodes).mockClear();
  vi.mocked(api.getWorkflowRunGraph).mockRejectedValue(new ApiError(503, "Retry later"));
  await act(async () => {
    await hook.result.current.refetch();
  });
  await waitFor(() => expect(hook.result.current.error).toBeTruthy());
  expect(hook.result.current.refused).toBe(false);
  expect(hook.result.current.nodes).toEqual([]);
});

it("reads final node output once when metadata settles before the last node poll", async () => {
  const { client, wrapper } = setup();
  vi.mocked(api.getWorkflowRun).mockResolvedValue({ ...run, status: "running" });
  const hook = renderHook(() => useNodeDebugRun("r", "wf", "target"), { wrapper });
  await waitFor(() => expect(api.listWorkflowRunNodes).toHaveBeenCalledOnce());
  vi.mocked(api.getWorkflowRun).mockResolvedValue(run);
  vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({
    items: [
      {
        id: "node-row",
        node_instance_id: "target",
        scope_path: [],
        status: "succeeded",
        waiting_reason: null,
        attempts: 1,
        cost: 0,
        error: null,
        output: { result: 42 },
        last_attempt_status: "completed",
        late_output: null,
        started_at: null,
        ended_at: null,
      },
    ],
    total: 1,
  });
  await act(async () => {
    await client.invalidateQueries({
      queryKey: qk.workflows.run("r"),
      predicate: (query) => query.queryKey[3] === "node-debug-read",
    });
  });
  await waitFor(() => expect(hook.result.current.nodes[0]?.output).toEqual({ result: 42 }));
  expect(api.listWorkflowRunNodes).toHaveBeenCalledTimes(2);
  await act(async () => {
    await client.invalidateQueries({
      queryKey: qk.workflows.run("r"),
      predicate: (query) => query.queryKey[3] === "node-debug-read",
    });
  });
  expect(api.listWorkflowRunNodes).toHaveBeenCalledTimes(2);
  vi.mocked(api.getWorkflowRun).mockRejectedValue(new ApiError(503, "Unavailable"));
  await act(async () => {
    await client.invalidateQueries({
      queryKey: qk.workflows.run("r"),
      predicate: (query) => query.queryKey[3] === "node-debug-read",
    });
  });
  await waitFor(() => expect(hook.result.current.run).toBeNull());
  vi.mocked(api.getWorkflowRun).mockResolvedValue(run);
  await act(async () => {
    await client.invalidateQueries({
      queryKey: qk.workflows.run("r"),
      predicate: (query) => query.queryKey[3] === "node-debug-read",
    });
  });
  await waitFor(() => expect(hook.result.current.run?.id).toBe("r"));
  expect(api.listWorkflowRunNodes).toHaveBeenCalledTimes(2);
});
