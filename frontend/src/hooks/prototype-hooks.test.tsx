import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { readVerifiedPrototype } from "@/lib/prototype-playtest";
import {
  getWorkflowRun,
  getWorkflowRunGraph,
  listWorkflowRunNodes,
} from "@/lib/workflows/runs-api";
import type { WorkflowGraph, WorkflowRunRead } from "@/lib/workflows/types";
import { usePrototypePlaytest } from "./use-prototype-playtest";
import { usePrototypeRunEvidence } from "./use-prototype-run-evidence";

vi.mock("@/lib/prototype-playtest", () => ({ readVerifiedPrototype: vi.fn() }));
vi.mock("@/lib/workflows/runs-api", () => ({
  getWorkflowRun: vi.fn(),
  getWorkflowRunGraph: vi.fn(),
  listWorkflowRunNodes: vi.fn(),
}));

function testProvider() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => vi.clearAllMocks());

it("checks candidate bytes only when enabled and indexes them by version", async () => {
  vi.mocked(readVerifiedPrototype)
    .mockResolvedValueOnce("verified a")
    .mockResolvedValueOnce("verified b");
  const { result, rerender } = renderHook(
    ({ version, allowed }) => usePrototypePlaytest("project-1", version, allowed),
    { wrapper: testProvider(), initialProps: { version: "fingerprint-a", allowed: false } },
  );
  expect(readVerifiedPrototype).not.toHaveBeenCalled();
  rerender({ version: "fingerprint-a", allowed: true });
  await waitFor(() => expect(result.current.data).toBe("verified a"));
  rerender({ version: "fingerprint-b", allowed: true });
  await waitFor(() => expect(result.current.data).toBe("verified b"));
  expect(vi.mocked(readVerifiedPrototype).mock.calls).toEqual([
    ["project-1", "fingerprint-a"],
    ["project-1", "fingerprint-b"],
  ]);
});

it("loads the run, nodes and versioned graph together for the selected run", async () => {
  const run = { id: "run-1", workflow_id: "workflow-1" } as WorkflowRunRead;
  const graph: WorkflowGraph = {
    entry_node_id: "node-1",
    nodes: [],
    edges: [],
    bindings: [],
    scopes: [],
  };
  vi.mocked(getWorkflowRun).mockResolvedValue(run);
  vi.mocked(listWorkflowRunNodes).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(getWorkflowRunGraph).mockResolvedValue(graph);

  const { result, rerender } = renderHook(
    ({ enabled }) => usePrototypeRunEvidence("run-1", enabled),
    {
      wrapper: testProvider(),
      initialProps: { enabled: false },
    },
  );
  expect(getWorkflowRun).not.toHaveBeenCalled();
  rerender({ enabled: true });
  await waitFor(() => expect(result.current.data).toEqual({ run, nodes: [], graph }));
  expect(getWorkflowRun).toHaveBeenCalledWith("run-1");
  expect(listWorkflowRunNodes).toHaveBeenCalledWith("run-1");
  expect(getWorkflowRunGraph).toHaveBeenCalledWith("run-1");
});
