import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import * as api from "@/lib/workflows/runs-api";
import type { WorkflowNodeRunRead, WorkflowRunRead } from "@/lib/workflows/types";
import {
  forgetNodeDebugSessions,
  nodeDebugSessionKey,
  readNodeDebugSession,
} from "@/lib/workflows/debug-session";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { useNodeDebugSamples, useNodeDebugSession } from "./use-node-debug-session";

vi.mock("@/lib/workflows/runs-api", () => ({
  listRunHistory: vi.fn(),
  getWorkflowRun: vi.fn(),
  getWorkflowRunGraph: vi.fn(),
  listWorkflowRunNodes: vi.fn(),
}));

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  onTestFinished(() => client.clear());
  return function DebugSessionProvider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function run(id: string, fields: Partial<WorkflowRunRead> = {}): WorkflowRunRead {
  return {
    id,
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
    root_run_id: id,
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    tested_step: null,
    can_cancel: true,
    started_at: "2026-12-09T12:00:00Z",
    ended_at: "2026-12-09T12:00:01Z",
    created_at: "2026-12-09T12:00:00Z",
    ...fields,
  };
}

function row(id: string, output: Record<string, unknown>): WorkflowNodeRunRead {
  return {
    id: "row-" + id,
    node_instance_id: id,
    scope_path: [],
    status: "succeeded",
    waiting_reason: null,
    attempts: 1,
    cost: 0,
    error: null,
    output,
    last_attempt_status: "completed",
    late_output: null,
    started_at: null,
    ended_at: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetNodeDebugSessions();
  useAuthStore.setState({
    sessionOwnerId: "owner",
    user: null,
    isAuthenticated: true,
    sessionGeneration: 0,
  });
  useOrgStore.setState({ activeOrgId: "org" });
  vi.mocked(api.listRunHistory).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({ items: [], total: 0 });
});

describe("scoped node debug input", () => {
  it("keeps unauthenticated editor controls inert instead of restoring a previous account", () => {
    useAuthStore.setState({ isAuthenticated: false, sessionOwnerId: null });
    const hook = renderHook(() => useNodeDebugSession("wf", "node"));
    act(() => {
      hook.result.current.setInputText("must not persist");
      hook.result.current.clear();
    });
    expect(hook.result.current.hydrated).toBe(false);
    expect(hook.result.current.session).toEqual({});
    act(() => useAuthStore.setState({ isAuthenticated: true }));
    expect(hook.result.current.hydrated).toBe(false);
  });
  it("shares an edited form between quick/expanded instances and restores it after unmount", () => {
    const first = renderHook(() => useNodeDebugSession("wf", "node"));
    const second = renderHook(() => useNodeDebugSession("wf", "node"));
    act(() => {
      first.result.current.setInputText('{"args":');
      first.result.current.setFieldDrafts({ "args.plan": "{" });
      first.result.current.setInputMode("json");
      first.result.current.setSourceRunId("source");
      first.result.current.setSubmission({ startedAt: "2026-12-09T12:00:00Z" });
    });
    expect(second.result.current.session).toMatchObject({
      inputText: '{"args":',
      fieldDrafts: { "args.plan": "{" },
      inputMode: "json",
      sourceRunId: "source",
      submission: { startedAt: "2026-12-09T12:00:00Z" },
    });
    act(() =>
      first.result.current.setResult({
        runId: "accepted",
        input: { args: { n: 0 } },
        revision: 4,
        configSignature: "same-config",
      }),
    );
    expect(second.result.current.session.submission).toBeUndefined();
    first.unmount();
    second.unmount();
    const reopened = renderHook(() => useNodeDebugSession("wf", "node"));
    expect(reopened.result.current.session.result?.runId).toBe("accepted");
    act(() => reopened.result.current.clearResult());
    expect(reopened.result.current.session.result).toBeUndefined();
    expect(reopened.result.current.session.inputText).toBe('{"args":');
    act(() => reopened.result.current.clear());
    expect(reopened.result.current.session).toEqual({});
  });

  it("does not let a late request write into another tenant or account", () => {
    const hook = renderHook(() => useNodeDebugSession("wf", "node"));
    act(() => hook.result.current.setInputText("original"));
    const finishOldRequest = hook.result.current.setResult;
    act(() => useOrgStore.setState({ activeOrgId: "other" }));
    act(() =>
      finishOldRequest({ runId: "old-org-run", input: {}, revision: 1, configSignature: "old" }),
    );
    expect(hook.result.current.session).toEqual({});
    const key = nodeDebugSessionKey({
      userId: "owner",
      orgId: "org",
      workflowId: "wf",
      nodeId: "node",
    });
    expect(readNodeDebugSession(key).session).toEqual({ inputText: "original" });
    hook.unmount();
    act(() =>
      useAuthStore.setState({ isAuthenticated: false, sessionOwnerId: null, sessionGeneration: 1 }),
    );
    expect(readNodeDebugSession(key).session).toEqual({});
  });
});

describe("authorized complete-run samples", () => {
  it("rechecks a restored source on every mount before showing its cached output", async () => {
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("full"));
    vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({
      items: [row("model", { text: "cached" })],
      total: 1,
    });
    const provider = wrapper();
    const first = renderHook(() => useNodeDebugSamples("wf", "full"), { wrapper: provider });
    await waitFor(() => expect(first.result.current.data.model).toBeDefined());
    first.unmount();
    let finish!: (value: WorkflowRunRead) => void;
    vi.mocked(api.getWorkflowRun).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const restored = renderHook(() => useNodeDebugSamples("wf", "full"), { wrapper: provider });
    expect(restored.result.current.data).toEqual({});
    expect(restored.result.current.isLoading).toBe(true);
    await act(async () => finish(run("full")));
    await waitFor(() => expect(restored.result.current.data.model).toBeDefined());
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2);
  });
  it("reads a complete test/real source independently of repeated single-node history", async () => {
    vi.mocked(api.listRunHistory).mockResolvedValue({
      items: [run("full", { mode: "real" })],
      total: 1,
    });
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("full", { mode: "real" }));
    vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({
      items: [row("trigger", { prompt: "notes" }), row("model", { structured: { groups: [] } })],
      total: 2,
    });
    const hook = renderHook(() => useNodeDebugSamples("wf"), { wrapper: wrapper() });
    await waitFor(() =>
      expect(hook.result.current.data.trigger?.output).toEqual({ prompt: "notes" }),
    );
    expect(api.listRunHistory).toHaveBeenCalledWith({
      workflowId: "wf",
      stepTest: false,
      limit: 25,
      page: 0,
    });
    expect(hook.result.current.data.model?.runId).toBe("full");
    expect(hook.result.current.run?.mode).toBe("real");
  });

  it("allows a failed complete run's available fields without inventing missing output", async () => {
    const failed = run("failed", { status: "failed" });
    vi.mocked(api.listRunHistory).mockResolvedValue({ items: [failed], total: 1 });
    vi.mocked(api.getWorkflowRun).mockResolvedValue(failed);
    vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({
      items: [row("trigger", { prompt: "notes" })],
      total: 1,
    });
    const hook = renderHook(() => useNodeDebugSamples("wf", "failed"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.data.trigger).toBeDefined());
    expect(hook.result.current.data.model).toBeUndefined();
    expect(hook.result.current.run?.status).toBe("failed");
  });

  it("can load older history without changing the default selected sample", async () => {
    vi.mocked(api.listRunHistory).mockImplementation(async (query) =>
      query.page === 0
        ? { items: [run("first", { status: "cancelled" })], total: 2 }
        : { items: [run("older-success")], total: 2 },
    );
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("first", { status: "cancelled" }));
    const hook = renderHook(() => useNodeDebugSamples("wf"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.selectedRunId).toBe("first"));
    await waitFor(() => expect(hook.result.current.hasMore).toBe(true));
    await act(async () => {
      await hook.result.current.loadMore();
    });
    await waitFor(() =>
      expect(hook.result.current.runs.map((item) => item.id)).toEqual(["first", "older-success"]),
    );
    expect(hook.result.current.selectedRunId).toBe("first");
    expect(hook.result.current.hasMore).toBe(false);
  });

  it("validates a restored run before reading its node data", async () => {
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("foreign", { workflow_id: "different" }));
    const hook = renderHook(() => useNodeDebugSamples("wf", "foreign"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.refused).toBe(true));
    expect(api.listWorkflowRunNodes).not.toHaveBeenCalled();
    expect(hook.result.current.data).toEqual({});
  });

  it.each([401, 403, 404])(
    "exposes a refused selection (%s) without recovering unauthorized output",
    async (status) => {
      vi.mocked(api.getWorkflowRun).mockRejectedValue(new ApiError(status, "Refused"));
      const hook = renderHook(() => useNodeDebugSamples("wf", "gone"), { wrapper: wrapper() });
      await waitFor(() => expect(hook.result.current.refused).toBe(true));
      expect(api.listWorkflowRunNodes).not.toHaveBeenCalled();
      expect(hook.result.current.data).toEqual({});
    },
  );

  it("keeps a transient read failure retryable instead of replacing the selected source", async () => {
    vi.mocked(api.getWorkflowRun).mockRejectedValue(new ApiError(503, "Unavailable"));
    const hook = renderHook(() => useNodeDebugSamples("wf", "retryable"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.error).toBeTruthy());
    expect(hook.result.current.refused).toBe(false);
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("retryable"));
    await act(async () => {
      await hook.result.current.refetch();
    });
    await waitFor(() => expect(hook.result.current.run?.id).toBe("retryable"));
    expect(hook.result.current.runs.map((item) => item.id)).toContain("retryable");
  });

  it("does not query samples without a current authenticated identity", async () => {
    useAuthStore.setState({ sessionOwnerId: null, isAuthenticated: false });
    const hook = renderHook(() => useNodeDebugSamples("wf", "private"), { wrapper: wrapper() });
    await act(async () => {
      await hook.result.current.refetch();
    });
    expect(api.listRunHistory).not.toHaveBeenCalled();
    expect(api.getWorkflowRun).not.toHaveBeenCalled();
    expect(hook.result.current.data).toEqual({});
  });

  it("refreshes an authorized source and hides its output when access is revoked", async () => {
    vi.mocked(api.getWorkflowRun).mockResolvedValue(run("full"));
    vi.mocked(api.listWorkflowRunNodes).mockResolvedValue({
      items: [row("model", { text: "old" })],
      total: 1,
    });
    const hook = renderHook(() => useNodeDebugSamples("wf", "full"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.data.model).toBeDefined());
    vi.mocked(api.listWorkflowRunNodes).mockRejectedValue(new ApiError(403, "Revoked"));
    await act(async () => {
      await hook.result.current.refetch();
    });
    await waitFor(() => expect(hook.result.current.refused).toBe(true));
    expect(hook.result.current.data).toEqual({});
  });

  it("can refresh empty history without requesting an invented run", async () => {
    const hook = renderHook(() => useNodeDebugSamples("wf"), { wrapper: wrapper() });
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    await act(async () => {
      await hook.result.current.refetch();
    });
    expect(api.getWorkflowRun).not.toHaveBeenCalled();
  });
});

it("offers matching node tests as actual-input samples without presenting their output as upstream data", async () => {
  const step = run("step", {
    tested_step: { node_id: "script", label: null, definition_id: "code.python.simple" },
  });
  vi.mocked(api.listRunHistory).mockResolvedValue({
    items: [
      step,
      run("other-step", {
        tested_step: { node_id: "other", label: null, definition_id: "code.python.simple" },
      }),
    ],
    total: 2,
  });
  vi.mocked(api.getWorkflowRun).mockResolvedValue(step);
  vi.mocked(api.getWorkflowRunGraph).mockResolvedValue({
    entry_node_id: "script",
    nodes: [
      {
        id: "script",
        definition_id: "code.python.simple",
        definition_version: 1,
        layout: { x: 0, y: 0 },
        config: {},
      },
    ],
    bindings: [],
    edges: [],
    scopes: [],
  });
  const hook = renderHook(() => useNodeDebugSamples("wf", "step", "script"), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(hook.result.current.stepInput).toEqual({}));
  expect(hook.result.current.data).toEqual({});
  expect(hook.result.current.runs.map((value) => value.id)).toEqual(["step"]);
  expect(api.listRunHistory).toHaveBeenCalledWith({ workflowId: "wf", limit: 25, page: 0 });
  expect(api.listWorkflowRunNodes).not.toHaveBeenCalled();
  await act(async () => {
    await hook.result.current.refetch();
  });
  expect(api.getWorkflowRunGraph).toHaveBeenCalledTimes(2);
});

it("refuses a node sample whose authorized metadata points to another node or malformed snapshot", async () => {
  const step = run("step", {
    tested_step: { node_id: "script", label: null, definition_id: "code.python.simple" },
  });
  vi.mocked(api.listRunHistory).mockResolvedValue({ items: [step], total: 1 });
  vi.mocked(api.getWorkflowRun).mockResolvedValue(step);
  vi.mocked(api.getWorkflowRunGraph).mockResolvedValue({
    entry_node_id: "other",
    nodes: [],
    edges: [],
    bindings: [],
    scopes: [],
  });
  const hook = renderHook(() => useNodeDebugSamples("wf", "step", "script"), {
    wrapper: wrapper(),
  });
  await waitFor(() => expect(hook.result.current.refused).toBe(true));
  expect(hook.result.current.stepInput).toBeNull();
  expect(hook.result.current.data).toEqual({});
});
