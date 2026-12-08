import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api-client";
import { useProjectResourceReadiness } from "./use-project-resources";
import { projectFlowApi } from "@/lib/project-flow-api";
import { qk } from "@/lib/query-keys";
import { useAuthStore } from "@/stores";
import { toast } from "sonner";
import {
  useProjectExecutions,
  useMilestoneWorkflow,
  useProjectFlow,
  useProjectSignoffs,
  useRecentProjectFlows,
  useWorkflowProjectBindings,
} from "./use-project-flow";

vi.mock("@/lib/api-client", async (original) => ({
  ...(await original<typeof import("@/lib/api-client")>()),
  apiClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const get = vi.mocked(apiClient.get);
const post = vi.mocked(apiClient.post);
function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  function wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return { client, wrapper };
}

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.setState({ user: null });
});

describe("project flow execution", () => {
  it("feeds each accepted revision to the project cache and refreshes discussions after opening one", async () => {
    const { client, wrapper } = setup();
    const flow = { id: "f", project_id: "p", nodes: [] };
    get.mockResolvedValue(null);
    const { result } = renderHook(() => useProjectFlow("p"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("/projects/p/flow");
    const item = {
      kind: "playable",
      version: "v2",
      reference_url: "/review",
      external_task_id: null,
      input_versions: {},
      expected_node_revision: 2,
    };
    const decision = {
      dimension: "overall",
      verdict: "accepted",
      note: "verified",
      expected_node_revision: 3,
    } as const;
    const receipt = { build_sha256: "hash", expected_node_revision: 4 };
    client.setQueryData(qk.conversations.list(), []);
    client.setQueryData(qk.conversations.inProject("p"), []);
    post.mockResolvedValue(flow);
    await act(async () => {
      await result.current.initialize.mutateAsync();
      await result.current.openDiscussion.mutateAsync({ nodeKey: "prototype", title: "Playtest" });
      await result.current.addDeliverable.mutateAsync({ nodeKey: "prototype", data: item });
      await result.current.decide.mutateAsync({
        nodeKey: "prototype",
        deliverableId: "item",
        data: decision,
      });
      await result.current.signoffBuild.mutateAsync({ executionId: "run/2", data: receipt });
    });
    expect(post.mock.calls).toEqual([
      ["/projects/p/flow", { template_key: "mobile-game" }],
      ["/projects/p/flow/nodes/prototype/discussion", { title: "Playtest" }],
      ["/projects/p/flow/nodes/prototype/deliverables", item],
      ["/projects/p/flow/nodes/prototype/deliverables/item/decisions", decision],
      ["/projects/p/flow/nodes/production/executions/run%2F2/sign-off", receipt],
    ]);
    expect(client.getQueryData(qk.projects.flow("p"))).toEqual(flow);
    expect(client.getQueryState(qk.conversations.list())?.isInvalidated).toBe(true);
    expect(client.getQueryState(qk.conversations.inProject("p"))?.isInvalidated).toBe(true);
    post.mockRejectedValue(new Error("revision conflict"));
    await act(async () => {
      await expect(result.current.initialize.mutateAsync()).rejects.toThrow("revision conflict");
    });
    expect(toast.error).toHaveBeenCalledWith("revision conflict");
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(1));
  });

  it("refreshes just the milestone workflow and its executions after starting each", async () => {
    const { wrapper } = setup();
    const path = "/projects/p/flow/nodes/device";
    const job = { objective: "test restart", input_versions: { build: "v2" } };
    get.mockImplementation(async (url) =>
      url.endsWith("/executions")
        ? { runs: post.mock.calls.length ? [{ id: "job" }] : [] }
        : { id: "w", name: "review", run_ids: post.mock.calls.length ? ["r"] : [] },
    );
    post.mockResolvedValue({ id: "r" });
    const { result, rerender } = renderHook(
      ({ enabled }) => ({
        runs: useProjectExecutions("p", "device", enabled),
        workflow: useMilestoneWorkflow("p", "device"),
      }),
      { initialProps: { enabled: false }, wrapper },
    );
    await waitFor(() => expect(result.current.workflow.query.isSuccess).toBe(true));
    expect(get).not.toHaveBeenCalledWith(path + "/executions");
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.runs.query.data?.runs).toEqual([]));
    await act(async () => {
      await result.current.runs.start.mutateAsync(job);
      await result.current.workflow.start.mutateAsync({ brief: "When", reference: "where" });
    });
    expect(post.mock.calls).toEqual([
      [path + "/executions", job],
      [path + "/workflow", { brief: "When", reference: "where" }],
    ]);
    await waitFor(() => expect(result.current.workflow.query.data?.run_ids).toEqual(["r"]));
    expect(result.current.runs.query.data?.runs).toEqual([{ id: "job" }]);
  });

  it("loads organization workflow bindings only when enabled and resolves each recent project's own flow", async () => {
    const { wrapper } = setup();
    get.mockImplementation(async (url) => ({ id: url }));
    const { result, rerender } = renderHook(
      ({ enabled }) => ({
        bindings: useWorkflowProjectBindings(enabled),
        recent: useRecentProjectFlows(["a", "b"]),
      }),
      { initialProps: { enabled: false }, wrapper },
    );
    await waitFor(() =>
      expect(result.current.recent.map((q) => q.data?.id)).toEqual([
        "/projects/a/flow",
        "/projects/b/flow",
      ]),
    );
    expect(get).not.toHaveBeenCalledWith("/projects/flow/workflow-bindings");
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.bindings.isSuccess).toBe(true));
    expect(get).toHaveBeenCalledWith("/projects/flow/workflow-bindings");
  });

  it("reads only durable workflow-run references from the chat tail", async () => {
    get.mockResolvedValue({
      items: [
        {},
        {
          parts: [
            { type: "text" },
            { type: "workflow_run" },
            { type: "workflow_run", run_id: "r" },
          ],
        },
      ],
    });
    await expect(projectFlowApi.historyRunIds("chat/1")).resolves.toEqual(["r"]);
    expect(get).toHaveBeenCalledWith("/conversations/chat%2F1/messages?latest=true&limit=2");
  });

  it("pages signable projects, filters by access and returns the most recent receipts first", async () => {
    const { wrapper } = setup();
    const project = (id: string, can_use = true, can_edit = true) => ({
      id,
      can_use,
      can_edit,
      owner_user_id: "u",
    });
    const flow = (id: string) => ({
      nodes: [
        {
          key: "production",
          deliverables: [],
          required_inputs: [],
          required_outputs: ["build"],
          pending_build: { execution_id: id, version: "v1", created_at: id },
        },
      ],
    });
    get.mockImplementation(async (url) => {
      if (url.includes("skip=0"))
        return {
          items: [
            project("old"),
            ...Array.from({ length: 99 }, (_, index) => project("hidden-" + index, false)),
          ],
          total: 102,
        };
      if (url.includes("skip=100"))
        return { items: [project("new"), project("view", true, false)], total: 102 };
      return flow(url.includes("new") ? "2026-12" : "2026-11");
    });
    const { result, rerender } = renderHook(({ enabled }) => useProjectSignoffs(enabled), {
      wrapper,
      initialProps: { enabled: false },
    });
    expect(result.current.items).toEqual([]);
    act(() =>
      useAuthStore.setState({
        user: {
          id: "u",
          email: "reviewer@example.com",
          is_active: true,
          created_at: "2026-01-01T00:00:00Z",
        },
      }),
    );
    rerender({ enabled: true });
    await waitFor(() =>
      expect(result.current.items.map((x) => x.project.id)).toEqual(["new", "old"]),
    );
    expect(get).not.toHaveBeenCalledWith("/projects/hidden-0/flow");
    get.mockClear();
    await act(async () => {
      await result.current.refetch();
    });
    expect(get).toHaveBeenCalledWith("/projects/new/flow");
    get.mockImplementation(async () => {
      throw new Error("offline");
    });
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.error).toEqual(new Error("offline")));
    get.mockImplementation(async (url) =>
      url.includes("skip=") ? { items: [], total: 0 } : { nodes: [] },
    );
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.items).toEqual([]));
    expect(result.current.error).toBeFalsy();
  });
});

it("switches between the entire project readiness list and a single member", async () => {
  const { wrapper } = setup();
  get.mockResolvedValue({ items: [] });
  const { result, rerender } = renderHook(
    ({ member }: { member: string | null }) => useProjectResourceReadiness("p", member),
    { wrapper, initialProps: { member: null as string | null } },
  );
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(get).toHaveBeenCalledWith("/projects/p/resource-readiness");
  rerender({ member: "teammate" });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(get).toHaveBeenLastCalledWith("/projects/p/resource-readiness?user_id=teammate");
});
