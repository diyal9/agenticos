import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useOrgStore } from "@/stores";
import { refreshRunLists } from "@/hooks/use-workflow-runs";
import { useAuthStore } from "@/stores/auth-store";
import { useProjectTasks, useProjectTaskWorkspace } from "./use-project-tasks";
import * as api from "@/lib/project-task-api";
import { updateDurableTask, type DurableTask } from "@/lib/tasks-api";
vi.mock("@/lib/project-task-api", () => ({
  getProjectTaskBoard: vi.fn(),
  createProjectTask: vi.fn(),
  getProjectTaskWorkspace: vi.fn(),
  ensureTaskWorkingConversation: vi.fn(),
  startTaskWorkflow: vi.fn(),
}));
vi.mock("@/lib/tasks-api", () => ({ updateDurableTask: vi.fn() }));
vi.mock("@/hooks/use-workflow-runs", () => ({ refreshRunLists: vi.fn() }));
let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
const task: DurableTask = {
  id: "task",
  title: "A commitment",
  description: "Original instructions",
  status: "planned",
  table_id: "table",
  board_id: "board",
  scope: "project",
  scope_id: "project",
  revision: 3,
  conversation_id: "routine",
  outcome_id: null,
  created_at: "2026-12-10",
  assignee_user_id: null,
  assignee_agent_id: null,
  start_at: null,
  due_at: null,
  next_actor: "user",
};
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  useOrgStore.setState({ activeOrgId: "org" });
  useAuthStore.setState({
    user: { id: "person", email: "person@example.test", is_active: true, created_at: "2026-12-10" },
  });
  vi.mocked(api.getProjectTaskBoard).mockResolvedValue({
    board: null,
    can_create: true,
    items: [task],
    has_more: true,
  });
  vi.mocked(api.getProjectTaskWorkspace).mockResolvedValue({
    task,
    project_id: "project",
    working_conversation: null,
    source_conversation: { id: "source", title: null },
    runs: [],
    can_edit: true,
    can_run: false,
  });
});
it("keeps project record pagination and invalidates the same board after an explicit change", async () => {
  const invalidate = vi.spyOn(client, "invalidateQueries");
  vi.mocked(updateDurableTask).mockResolvedValue({ ...task, status: "done" });
  const { result } = renderHook(() => useProjectTasks("project", 50), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(api.getProjectTaskBoard).toHaveBeenCalledWith("project", 50, expect.any(AbortSignal));
  await act(() => result.current.update.mutateAsync({ task, status: "done" }));
  expect(updateDurableTask).toHaveBeenCalledWith(task, "done");
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["projects", "task-board", "person:org", "project"],
  });
});
it("ensures only the stable working conversation while leaving routine and source identities intact", async () => {
  vi.mocked(api.ensureTaskWorkingConversation).mockResolvedValue({ id: "working", title: null });
  const { result } = renderHook(() => useProjectTaskWorkspace("task"), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(api.ensureTaskWorkingConversation).not.toHaveBeenCalled();
  await act(() => result.current.ensureConversation.mutateAsync());
  await waitFor(() => expect(result.current.data?.working_conversation?.id).toBe("working"));
  expect(result.current.data?.task.conversation_id).toBe("routine");
  expect(result.current.data?.source_conversation?.id).toBe("source");
});
it("does not refresh a new organization when an old create response arrives", async () => {
  let finish: ((value: DurableTask) => void) | undefined;
  vi.mocked(api.createProjectTask).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const { result } = renderHook(() => useProjectTasks("project"), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  let pending: Promise<DurableTask> | undefined;
  act(() => {
    pending = result.current.create.mutateAsync({
      title: task.title,
      description: task.description,
      external_id: "same",
    });
  });
  await waitFor(() => expect(api.createProjectTask).toHaveBeenCalledOnce());
  act(() => useOrgStore.setState({ activeOrgId: "other" }));
  await act(async () => {
    finish?.(task);
    await pending;
  });
  expect(invalidate).not.toHaveBeenCalled();
});
it("refreshes this task's actual run list after starting without completing the task", async () => {
  const { result } = renderHook(() => useProjectTaskWorkspace("task"), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const run = {
    id: "new-run",
    workflow_id: "workflow",
    workflow_version_id: "version",
    workflow_name: "Review",
    status: "queued" as const,
    created_at: "2026-12-10",
    task_id: "task",
    mode: "real" as const,
    triggered_by: "manual",
    budget_limit: null,
    spent_cost: 0,
    cost_is_partial: false,
    deadline_at: null,
    paused_reason: null,
    error: null,
    output: null,
    root_run_id: "new-run",
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    can_cancel: true,
    started_at: null,
    ended_at: null,
  };
  vi.mocked(api.startTaskWorkflow).mockResolvedValue(run);
  vi.mocked(api.getProjectTaskWorkspace).mockResolvedValue({
    ...result.current.data!,
    runs: [run],
  });
  const input = {
    workflow_id: "workflow",
    input: { text: "Exact feedback" },
    expected_revision: 3,
    client_request_id: "stable-request",
  };
  await act(() => result.current.startWorkflow.mutateAsync(input));
  await waitFor(() =>
    expect(result.current.data?.runs.map((item) => item.id)).toEqual(["new-run"]),
  );
  expect(api.startTaskWorkflow).toHaveBeenCalledWith("task", input);
  expect(refreshRunLists).toHaveBeenCalledWith(client, "workflow", "project");
  expect(result.current.data?.task.status).toBe("planned");
  expect(updateDurableTask).not.toHaveBeenCalled();
});

it("scopes each normalized server filter without changing the unfiltered cache prefix", async () => {
  const { result, rerender } = renderHook(
    ({ q, status }: { q: string; status: "done" | "planned" | undefined }) =>
      useProjectTasks("project", 50, { q, status }),
    { wrapper, initialProps: { q: "  needle  ", status: "done" } },
  );
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(api.getProjectTaskBoard).toHaveBeenLastCalledWith("project", 50, expect.any(AbortSignal), {
    q: "needle",
    status: "done",
  });
  expect(
    client.getQueryData([
      "projects",
      "task-board",
      "person:org",
      "project",
      50,
      { q: "needle", status: "done" },
    ]),
  ).toBeDefined();
  const reads = vi.mocked(api.getProjectTaskBoard).mock.calls.length;
  rerender({ q: "needle", status: "done" });
  expect(api.getProjectTaskBoard).toHaveBeenCalledTimes(reads);
  rerender({ q: "needle", status: "planned" });
  await waitFor(() =>
    expect(api.getProjectTaskBoard).toHaveBeenLastCalledWith(
      "project",
      50,
      expect.any(AbortSignal),
      { q: "needle", status: "planned" },
    ),
  );
  rerender({ q: "   ", status: undefined });
  await waitFor(() =>
    expect(api.getProjectTaskBoard).toHaveBeenLastCalledWith(
      "project",
      50,
      expect.any(AbortSignal),
    ),
  );
  expect(
    client.getQueryData(["projects", "task-board", "person:org", "project", 50]),
  ).toBeDefined();
});
