import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import {
  forgetNodeDebugSessions,
  nodeDebugConfigSignature,
  nodeDebugSessionKey,
  readNodeDebugSession,
  writeNodeDebugSession,
} from "@/lib/workflows/debug-session";
import { graph, makeDefinition, node } from "../validation/fixtures";
import { QuickStepEditor } from "./quick-step-editor";

const requests = vi.hoisted(() => ({ start: vi.fn(), read: vi.fn() }));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRuns: () => ({ start: { mutateAsync: requests.start } }),
}));
vi.mock("@/hooks/use-node-debug-run", () => ({ useNodeDebugRun: () => requests.read() }));
vi.mock("@/hooks/use-node-debug-session", async (original) => ({
  ...(await original<typeof import("@/hooks/use-node-debug-session")>()),
  useNodeDebugSamples: () => ({
    runs: [],
    run: null,
    selectedRunId: null,
    data: {},
    isLoading: false,
    error: null,
    refused: false,
    refetch: vi.fn(),
    hasMore: false,
    loadingMore: false,
    loadMore: vi.fn(),
  }),
}));
vi.mock("@/components/providers/currency-provider", () => ({
  useMoney: () => ({ runCost: () => "0" }),
}));
vi.mock("../property-panel/code-editor", () => ({
  CodeEditor: ({ value }: { value: string }) => (
    <textarea aria-label="Python" readOnly value={value} />
  ),
}));
vi.mock("../property-panel/node-form", () => ({ NodeForm: () => null }));
vi.mock("@/components/chat/markdown-content", () => ({
  MarkdownContent: ({ content }: { content: string }) => <p>{content}</p>,
}));

const script = node("script", "code.python.simple", { code: 'args["note"]' });
const definition = makeDefinition({
  id: script.definition_id,
  name: "Python",
  input_schema: { type: "object", properties: { args: { type: "object" } } },
});
const input = { args: { note: "Retained manual sample" } };
const draft = graph({ entry: script.id, nodes: [script] });
const executed = graph({
  entry: script.id,
  nodes: [script],
  bindings: [
    {
      target_node_id: script.id,
      target_field: "args",
      source: { kind: "literal", value: input.args },
    },
  ],
});
const sessionKey = nodeDebugSessionKey({
  userId: "quick-debug-owner",
  orgId: "quick-debug-org",
  workflowId: "quick-debug-workflow",
  nodeId: script.id,
});
const recorded = {
  inputText: JSON.stringify(input, null, 2),
  inputMode: "json" as const,
  result: {
    runId: "quick-debug-run",
    input,
    revision: 7,
    configSignature: nodeDebugConfigSignature(script, draft),
  },
};

beforeEach(() => {
  forgetNodeDebugSessions();
  useAuthStore.setState({
    isAuthenticated: true,
    sessionOwnerId: "quick-debug-owner",
    sessionGeneration: 0,
    user: null,
  });
  useOrgStore.setState({ activeOrgId: "quick-debug-org" });
  useWorkflowEditorStore
    .getState()
    .load({ workflowId: "quick-debug-workflow", expectedRevision: 7 });
  useWorkflowEditorStore.getState().seedGraph(draft);
  writeNodeDebugSession(sessionKey, recorded);
});
afterEach(() => {
  useWorkflowEditorStore.getState().teardown();
  forgetNodeDebugSessions();
  vi.clearAllMocks();
});

it.each([false, true])(
  "keeps a failed debug result and manual input while returning to configuration (expanded=%s)",
  async (expanded) => {
    const error = { code: "PYTHON_ERROR", message: "KeyError: 'missing'" };
    requests.read.mockReturnValue({
      run: {
        id: recorded.result.runId,
        workflow_id: "quick-debug-workflow",
        tested_step: { node_id: script.id },
        status: "failed",
        created_at: "2026-12-11T00:00:00Z",
        started_at: "2026-12-11T00:00:00Z",
        ended_at: "2026-12-11T00:00:01Z",
        spent_cost: 0,
        cost_is_partial: false,
        error,
      },
      nodes: [{ node_instance_id: script.id, scope_path: [], output: null, error }],
      graph: executed,
      error: null,
      refetch: vi.fn(),
      cancel: { mutate: vi.fn(), isPending: false, error: null },
    });
    if (expanded) act(() => useWorkflowEditorStore.getState().editNode(script.id));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <QuickStepEditor
          canDebug
          node={script}
          graph={draft}
          catalog={[definition]}
          problems={[]}
          onClose={vi.fn()}
          onExpand={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Debug step" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The step could not complete");
    await user.click(screen.getByRole("button", { name: "Edit configuration" }));
    const configuration = screen.getByRole("tab", { name: "Configuration" });
    expect(configuration).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(configuration).toHaveFocus());
    expect(readNodeDebugSession(sessionKey).session).toEqual(recorded);
    expect(requests.start).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Debug step" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The step could not complete");
    expect(screen.getByText(/Run quick-de/)).toBeVisible();
    expect(readNodeDebugSession(sessionKey).session).toEqual(recorded);
    expect(requests.start).not.toHaveBeenCalled();
    client.clear();
  },
);
