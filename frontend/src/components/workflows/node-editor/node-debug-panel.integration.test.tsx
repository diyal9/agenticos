import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import {
  forgetNodeDebugSessions,
  nodeDebugSessionKey,
  writeNodeDebugSession,
  readNodeDebugSession,
} from "@/lib/workflows/debug-session";
import { ApiError } from "@/lib/api-error";
import type { Binding, BindingSource, NodeOutputRef, WorkflowRunRead } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { graph, makeDefinition, node, nodeOutputBinding, port } from "../validation/fixtures";
import { NodeDataContract } from "./node-data-contract";
import { NodeDebugPanel } from "./node-debug-panel";

const requests = vi.hoisted(() => ({
  start: vi.fn(),
  read: vi.fn(),
  retry: vi.fn(),
  cancel: vi.fn(),
  sampleRefused: false,
  sampleRuns: [] as WorkflowRunRead[],
  selectedSampleId: null as string | null,
  stepInput: null as Record<string, unknown> | null,
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRuns: () => ({ start: { mutateAsync: requests.start } }),
  useWorkflowRun: (id: string) => requests.read(id),
}));
vi.mock("@/hooks/use-node-debug-run", () => ({
  useNodeDebugRun: (id: string) => requests.read(id),
}));
vi.mock("@/components/providers/currency-provider", () => ({
  useMoney: () => ({ runCost: (cost: number) => String(cost) }),
}));
vi.mock("@/hooks/use-node-debug-session", async (original) => {
  const actual = await original<typeof import("@/hooks/use-node-debug-session")>();
  return {
    ...actual,
    useNodeDebugSamples: (_workflow: string, sourceRunId?: string) => ({
      stepInput: requests.stepInput,
      runs: requests.sampleRuns,
      run: null,
      selectedRunId: sourceRunId ?? requests.selectedSampleId,
      data: useWorkflowEditorStore((state) => state.stepData),
      isLoading: false,
      error: requests.sampleRefused ? new ApiError(403, "denied", null) : null,
      refused: requests.sampleRefused,
      refetch: requests.retry,
      hasMore: false,
      loadingMore: false,
      loadMore: requests.retry,
    }),
  };
});
vi.mock("@/components/chat/markdown-content", () => ({
  MarkdownContent: ({ content }: { content: string }) => <div>{content}</div>,
}));
vi.mock("./node-debug-sources", () => ({
  NodeDebugSources: ({ onSource }: { onSource: (id: string) => void }) => (
    <button onClick={() => onSource("chosen-source")}>Choose recorded source</button>
  ),
}));
const script = node("python", "code.python.simple");
const definition = makeDefinition({
  id: script.definition_id,
  input_schema: { type: "object", properties: { args: { type: "object" } } },
  output_schema: { type: "object", properties: { result: { type: "integer" } } },
});
const source = { ...node("source", "trigger.chat"), label: "Play notes" };
const draft = graph({
  entry: source.id,
  nodes: [source, script],
  bindings: [nodeOutputBinding("python", "args/value", "source", "out", ["value"])],
});
const base = { graph: draft, node: script, definition, canDebug: true, workflowId: "wf" };
const button = () => screen.getByRole("button", { name: "Run this step only" });
function result(status: string) {
  return {
    run: {
      id: "debug-run",
      workflow_id: "wf",
      tested_step: { node_id: "python" },
      status,
      started_at: "2026-12-01T10:00:00Z",
      ended_at: "2026-12-01T10:00:01Z",
      spent_cost: 0,
      cost_is_partial: false,
      error: null,
    },
    graph: graph({
      entry: "python",
      nodes: [script],
      bindings: [
        {
          target_node_id: "python",
          target_field: "args",
          source: { kind: "literal", value: { value: false } },
        },
      ],
    }),
    nodes: [{ node_instance_id: script.id, scope_path: [], output: { result: 0 }, error: null }],
    cancel: { isPending: false, mutate: requests.cancel },
    refetch: requests.retry,
    error: null,
  };
}
beforeEach(() => {
  forgetNodeDebugSessions();
  useAuthStore.setState({
    sessionOwnerId: "debug-tester",
    user: null,
    isAuthenticated: true,
    sessionGeneration: 0,
  });
  useOrgStore.setState({ activeOrgId: "debug-org" });
  useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 9 });
  for (const nodeId of ["python", "other"])
    writeNodeDebugSession(
      nodeDebugSessionKey({ userId: "debug-tester", orgId: "debug-org", workflowId: "wf", nodeId }),
      { inputMode: "json" },
    );
  requests.read.mockReturnValue(result("succeeded"));
  requests.sampleRefused = false;
  requests.sampleRuns = [];
  requests.selectedSampleId = null;
  requests.stepInput = null;
});
afterEach(() => {
  vi.clearAllMocks();
  useWorkflowEditorStore.getState().teardown();
});

describe("isolated node debugger", () => {
  it("uses the authenticated user identity when owner metadata is absent and keeps sensitive-shaped inputs in memory", async () => {
    act(() =>
      useAuthStore.setState({
        sessionOwnerId: null,
        user: {
          id: "debug-tester",
          email: "test@example.com",
          is_active: true,
          created_at: "2026-12-01T00:00:00Z",
        },
      }),
    );
    const key = nodeDebugSessionKey({
      userId: "debug-tester",
      orgId: "debug-org",
      workflowId: "wf",
      nodeId: "python",
    });
    writeNodeDebugSession(key, {
      inputMode: "json",
      inputText: '{"args":{"api_key":"sample-only"}}',
    });
    requests.start.mockRejectedValue("lost response");
    render(<NodeDebugPanel {...base} />);
    expect(screen.getByText(/cannot save this input locally/)).toBeVisible();
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("lost response"));
    expect(screen.getByRole("link", { name: "Check run history" })).toBeVisible();
  });
  it("discards a rejected POST after sign-out and disables admission without an authenticated scope", async () => {
    let reject!: (cause: Error) => void;
    requests.start.mockImplementation(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    render(<NodeDebugPanel {...base} />);
    fireEvent.click(button());
    act(() => useAuthStore.setState({ isAuthenticated: false, sessionOwnerId: null, user: null }));
    await act(async () => reject(new Error("old-scope failure")));
    expect(button()).toBeDisabled();
    expect(screen.queryByText("old-scope failure")).toBeNull();
    expect(useWorkflowEditorStore.getState().directTests.python).toBeUndefined();
  });
  it.each([403, 503])(
    "distinguishes a definite admission refusal from an uncertain server failure (%s)",
    async (status) => {
      requests.start.mockRejectedValue(new ApiError(status, "Admission problem"));
      render(<NodeDebugPanel {...base} />);
      fireEvent.click(button());
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Admission problem"));
      if (status === 403) expect(button()).toBeEnabled();
      else expect(screen.getByRole("link", { name: "Check run history" })).toBeVisible();
    },
  );
  it("persists the initial complete sample run, switches source explicitly and fills only absent manual fields", () => {
    requests.selectedSampleId = "initial-source";
    const key = nodeDebugSessionKey({
      userId: "debug-tester",
      orgId: "debug-org",
      workflowId: "wf",
      nodeId: "python",
    });
    writeNodeDebugSession(key, { inputMode: "json", inputText: '{"args":{"count":0}}' });
    useWorkflowEditorStore.setState({
      stepData: {
        source: { runId: "initial-source", output: { notes: "sample notes" }, error: null },
      },
    });
    render(
      <NodeDebugPanel
        {...base}
        graph={{
          ...draft,
          bindings: [nodeOutputBinding("python", "args/notes", "source", "out", ["notes"])],
        }}
      />,
    );
    expect(readNodeDebugSession(key).session.sourceRunId).toBe("initial-source");
    fireEvent.click(screen.getByRole("button", { name: "Choose recorded source" }));
    expect(readNodeDebugSession(key).session.sourceRunId).toBe("chosen-source");
    expect(screen.getByRole("textbox")).toHaveValue('{"args":{"count":0}}');
    fireEvent.click(screen.getByRole("button", { name: "Fill missing fields only" }));
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify({ args: { count: 0, notes: "sample notes" } }, null, 2),
    );
  });
  it("edits nullable Output text as plain Markdown without samples, restores it, and does not coerce an untouched null", async () => {
    const output = node("output", "core.output");
    const outputDefinition = makeDefinition({
      id: output.definition_id,
      input_schema: {
        type: "object",
        properties: { text: { anyOf: [{ type: "string" }, { type: "null" }] } },
      },
    });
    const outputGraph = graph({ entry: output.id, nodes: [output], bindings: [] });
    const key = nodeDebugSessionKey({
      userId: "debug-tester",
      orgId: "debug-org",
      workflowId: "wf",
      nodeId: output.id,
    });
    writeNodeDebugSession(key, { inputMode: "fields", inputText: '{"text":null}' });
    const view = render(
      <NodeDebugPanel {...base} node={output} definition={outputDefinition} graph={outputGraph} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
    expect(screen.getByRole("textbox")).toHaveValue('{"text":null}');
    fireEvent.click(screen.getByRole("button", { name: "Fields" }));
    fireEvent.change(screen.getByRole("textbox", { name: "text" }), {
      target: { value: "## Feedback\n- playable" },
    });
    expect(button()).toBeEnabled();
    expect(screen.queryByText("Enter a valid JSON value for this field.")).toBeNull();
    view.unmount();
    requests.start.mockResolvedValue({ id: "debug-run" });
    requests.read.mockReturnValue({
      ...result("succeeded"),
      run: { ...result("succeeded").run, tested_step: { node_id: output.id } },
      graph: graph({
        entry: output.id,
        nodes: [output],
        bindings: [
          {
            target_node_id: output.id,
            target_field: "text",
            source: { kind: "literal", value: "## Feedback\n- playable" },
          },
        ],
      }),
      nodes: [],
    });
    render(
      <NodeDebugPanel {...base} node={output} definition={outputDefinition} graph={outputGraph} />,
    );
    expect(screen.getByRole("textbox", { name: "text" })).toHaveValue("## Feedback\n- playable");
    expect(button()).toBeEnabled();
    fireEvent.click(button());
    await waitFor(() =>
      expect(requests.start).toHaveBeenCalledExactlyOnceWith({
        workflow_id: "wf",
        mode: "test",
        step: { node_id: output.id, input: { text: "## Feedback\n- playable" } },
      }),
    );
  });
  it("labels binding-derived notes and plan as undeclared requirements while preserving declared optional fields and the submitted input", async () => {
    const input = {
      args: {
        requiredChild: "required",
        optionalChild: "",
        notes: "play notes",
        plan: { count: 0 },
      },
    };
    writeNodeDebugSession(
      nodeDebugSessionKey({
        userId: "debug-tester",
        orgId: "debug-org",
        workflowId: "wf",
        nodeId: "python",
      }),
      { inputMode: "fields", inputText: JSON.stringify(input, null, 2) },
    );
    const mixedDefinition = {
      ...definition,
      input_schema: {
        type: "object",
        properties: {
          args: {
            type: "object",
            properties: { requiredChild: { type: "string" }, optionalChild: { type: "string" } },
            required: ["requiredChild"],
          },
        },
      },
    };
    const mapped = {
      ...draft,
      bindings: [
        nodeOutputBinding("python", "args/notes", "source", "out", ["notes"]),
        nodeOutputBinding("python", "args/plan", "source", "out", ["plan"]),
      ],
    };
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "sample", output: { notes: "sample", plan: {} }, error: null } },
    });
    requests.start.mockResolvedValue({ id: "debug-run" });
    render(<NodeDebugPanel {...base} definition={mixedDefinition} graph={mapped} />);
    for (const field of ["args.notes", "args.plan"]) {
      const control = screen.getByRole("textbox", { name: field }).closest("[data-debug-field]")!;
      expect(
        within(control as HTMLElement).getByText("From binding · requirement not declared"),
      ).toBeVisible();
      expect(within(control as HTMLElement).queryByText("Optional")).toBeNull();
    }
    expect(
      within(
        screen
          .getByRole("textbox", { name: "args.optionalChild" })
          .closest("[data-debug-field]") as HTMLElement,
      ).getByText("Optional"),
    ).toBeVisible();
    expect(
      within(
        screen
          .getByRole("textbox", { name: "args.requiredChild" })
          .closest("[data-debug-field]") as HTMLElement,
      ).getByText("Required"),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
    expect(screen.getByRole("textbox")).toHaveValue(JSON.stringify(input, null, 2));
    fireEvent.click(button());
    await waitFor(() =>
      expect(requests.start).toHaveBeenCalledExactlyOnceWith({
        workflow_id: "wf",
        mode: "test",
        step: { node_id: "python", input },
      }),
    );
  });
  it("keeps a cancellation failure visible beside the authorized input and output", () => {
    writeNodeDebugSession(
      nodeDebugSessionKey({
        userId: "debug-tester",
        orgId: "debug-org",
        workflowId: "wf",
        nodeId: "python",
      }),
      { result: { runId: "debug-run", input: { args: {} }, revision: 9, configSignature: "" } },
    );
    requests.read.mockReturnValue({
      ...result("running"),
      cancel: {
        isPending: false,
        mutate: requests.cancel,
        error: new Error("Stop request refused"),
      },
    });
    render(<NodeDebugPanel {...base} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Stop request refused");
    expect(screen.getByText("Input sent for this run")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Raw JSON" })).toBeEnabled();
  });
  it("keeps a wrongly typed args object and focuses a known rejected child field for repair", async () => {
    const key = nodeDebugSessionKey({
      userId: "debug-tester",
      orgId: "debug-org",
      workflowId: "wf",
      nodeId: "python",
    });
    writeNodeDebugSession(key, { inputText: '{"args":1}', inputMode: "fields" });
    const view = render(<NodeDebugPanel {...base} />);
    expect(screen.getByRole("textbox")).toHaveValue('{"args":1}');
    fireEvent.click(button());
    expect(screen.getByRole("alert")).toHaveTextContent("args");
    expect(screen.getByRole("textbox")).toHaveValue('{"args":1}');
    expect(requests.start).not.toHaveBeenCalled();
    const mapped = {
      ...draft,
      bindings: [nodeOutputBinding("python", "args/notes", "source", "out", ["notes"])],
    };
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "sample", output: { notes: "notes" }, error: null } },
    });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: '{"args":{"notes":"manual"}}' },
    });
    requests.start.mockRejectedValue(
      new ApiError(422, "Invalid input", {
        error: {
          code: "WORKFLOW_RUN_INPUT_INVALID",
          message: "Invalid input",
          details: {
            fields: [{ field: "step.input.args.notes", message: "Input should be a valid string" }],
          },
        },
      }),
    );
    view.rerender(<NodeDebugPanel {...base} graph={mapped} />);
    fireEvent.click(button());
    const repair = await screen.findByRole("button", { name: /args.notes/ });
    fireEvent.click(repair);
    expect(screen.getByRole("textbox", { name: "args.notes" })).toHaveValue("manual");
    expect(screen.getByRole("textbox", { name: "args.notes" })).toHaveFocus();
  });
  it("drops an old scope POST completion and hides the old in-memory result on an organization switch", async () => {
    let settle!: (run: { id: string }) => void;
    requests.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    render(<NodeDebugPanel {...base} />);
    fireEvent.click(button());
    expect(button()).toBeDisabled();
    act(() => useOrgStore.setState({ activeOrgId: "other-org" }));
    expect(screen.queryByText("Input sent for this run")).toBeNull();
    await act(async () => settle({ id: "old-scope-run" }));
    expect(useWorkflowEditorStore.getState().directTests.python).toBeUndefined();
    expect(useWorkflowEditorStore.getState().watchedRunId).toBeNull();
    expect(requests.read).not.toHaveBeenCalled();
  });
  it("clears a forbidden sample pointer and its restored input rather than silently prefilling another source", () => {
    writeNodeDebugSession(
      nodeDebugSessionKey({
        userId: "debug-tester",
        orgId: "debug-org",
        workflowId: "wf",
        nodeId: "python",
      }),
      {
        sourceRunId: "forbidden",
        inputText: '{"args":{"private":"hidden-draft"}}',
        fieldDrafts: { "args.plan": "private-draft" },
      },
    );
    requests.sampleRefused = true;
    const view = render(<NodeDebugPanel {...base} />);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.queryByText(/hidden-draft|private-draft/)).toBeNull();
    requests.sampleRefused = false;
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "other", output: { value: "another-source" }, error: null } },
    });
    view.rerender(<NodeDebugPanel {...base} />);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Use mapped samples" })).toBeDisabled();
  });
  it("edits notes without an args wrapper, preserves invalid plan JSON across remount, and keeps actions outside the scrolling body", () => {
    const draftKey = nodeDebugSessionKey({
      userId: "debug-tester",
      orgId: "debug-org",
      workflowId: "wf",
      nodeId: "python",
    });
    writeNodeDebugSession(draftKey, {
      inputMode: "fields",
      inputText: JSON.stringify({ args: { notes: "first", plan: { enabled: false, count: 0 } } }),
    });
    const mapped = {
      ...draft,
      bindings: [
        nodeOutputBinding("python", "args/notes", "source", "out", ["notes"]),
        nodeOutputBinding("python", "args/plan", "source", "out", ["plan"]),
      ],
    };
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "sample", output: { notes: "sample", plan: {} }, error: null } },
    });
    const view = render(<NodeDebugPanel {...base} graph={mapped} />);
    fireEvent.change(screen.getByRole("textbox", { name: "args.notes" }), {
      target: { value: "changed\nnotes" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "args.plan" }), {
      target: { value: "{" },
    });
    expect(button()).toBeDisabled();
    expect(button().closest("[data-debug-scroll]")).toBeNull();
    expect(button().closest("[data-debug-actions]")).not.toBeNull();
    view.unmount();
    render(<NodeDebugPanel {...base} graph={mapped} />);
    expect(screen.getByRole("textbox", { name: "args.notes" })).toHaveValue("changed\nnotes");
    expect(screen.getByRole("textbox", { name: "args.plan" })).toHaveValue("{");
    fireEvent.change(screen.getByRole("textbox", { name: "args.plan" }), {
      target: { value: '{"enabled":false,"count":0,"empty":"","null":null}' },
    });
    expect(button()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify(
        {
          args: {
            notes: "changed\nnotes",
            plan: { enabled: false, count: 0, empty: "", null: null },
          },
        },
        null,
        2,
      ),
    );
  });
  it("restores a result without POST, labels only changed node configuration as historical, and offers readable plus raw output", () => {
    writeNodeDebugSession(
      nodeDebugSessionKey({
        userId: "debug-tester",
        orgId: "debug-org",
        workflowId: "wf",
        nodeId: "python",
      }),
      { result: { runId: "debug-run", input: { args: {} }, revision: 9, configSignature: "" } },
    );
    requests.read.mockReturnValue({
      ...result("succeeded"),
      nodes: [
        {
          node_instance_id: "python",
          scope_path: [],
          output: { result: "## Feedback\n- First point" },
          error: null,
        },
      ],
    });
    const view = render(<NodeDebugPanel {...base} />);
    expect(requests.start).not.toHaveBeenCalled();
    expect(screen.getByText(/## Feedback/)).toBeVisible();
    act(() => useWorkflowEditorStore.setState({ isDirty: true }));
    view.rerender(<NodeDebugPanel {...base} node={{ ...script, label: "moved" }} />);
    expect(screen.queryByText("Historical configuration")).toBeNull();
    view.rerender(<NodeDebugPanel {...base} node={{ ...script, config: { code: "changed" } }} />);
    expect(screen.getByText("Historical configuration")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Raw JSON" }));
    expect(screen.getByText(/"result":/)).toBeVisible();
  });
  it("does not show cached input until the run read is authorized and clears inaccessible history", () => {
    writeNodeDebugSession(
      nodeDebugSessionKey({
        userId: "debug-tester",
        orgId: "debug-org",
        workflowId: "wf",
        nodeId: "python",
      }),
      {
        result: {
          runId: "debug-run",
          input: { args: { private: "cached-marker" } },
          revision: 9,
          configSignature: "",
        },
      },
    );
    requests.read.mockReturnValue({
      ...result("succeeded"),
      run: null,
      graph: null,
      nodes: [],
      error: new Error("offline"),
    });
    const view = render(<NodeDebugPanel {...base} />);
    expect(screen.queryByText(/cached-marker/)).toBeNull();
    requests.read.mockReturnValue({
      ...result("succeeded"),
      run: null,
      graph: null,
      nodes: [],
      error: new ApiError(403, "denied", null),
    });
    view.rerender(<NodeDebugPanel {...base} />);
    expect(
      screen.getByText("The previous result is unavailable or does not belong to this step."),
    ).toBeVisible();
    expect(requests.start).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).not.toHaveValue(expect.stringContaining("cached-marker"));
  });
  it("preserves unknown admission after a lost response without silently retrying", async () => {
    requests.start.mockRejectedValue(new Error("connection lost"));
    const view = render(<NodeDebugPanel {...base} />);
    fireEvent.click(button());
    await waitFor(() => expect(button()).toBeDisabled());
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "Check run history" })).toBeVisible(),
    );
    view.unmount();
    render(<NodeDebugPanel {...base} />);
    expect(button()).toBeDisabled();
    expect(requests.start).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "I checked the runs; continue editing" }));
    expect(button()).toBeEnabled();
  });
  it("preserves a pending submission and its actual result across a switch, without running either neighbour", async () => {
    useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 9 });
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "old", output: { value: false }, error: null } },
    });
    let finish!: (run: { id: string }) => void;
    requests.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    requests.read.mockReturnValue(result("running"));
    const view = render(<NodeDebugPanel key="python" {...base} />);
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify({ args: { value: false } }, null, 2),
    );
    const execute = button();
    act(() => {
      execute.click();
      execute.click();
    });
    expect(button()).toBeDisabled();
    view.rerender(<NodeDebugPanel key="other" {...base} node={{ ...script, id: "other" }} />);
    expect(button()).toBeEnabled();
    // An attempted restore invalidates autosave's token before its request can fail.
    act(() => {
      useWorkflowEditorStore.getState().discardPendingSave();
      useWorkflowEditorStore.getState().setConflict(10);
    });
    await act(async () => finish({ id: "debug-run" }));
    expect(requests.read).not.toHaveBeenCalled();
    view.rerender(<NodeDebugPanel key="python" {...base} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByText("Input sent for this run"));
    expect(screen.getByText(/"value": false/)).toBeVisible();
    expect(requests.start).toHaveBeenCalledExactlyOnceWith({
      workflow_id: "wf",
      mode: "test",
      step: { node_id: "python", input: { args: { value: false } } },
    });
    fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(requests.cancel).toHaveBeenCalledOnce();
    requests.read.mockReturnValue(result("succeeded"));
    view.rerender(<NodeDebugPanel key="python" {...base} />);
    act(() => useWorkflowEditorStore.setState({ expectedRevision: 10 }));
    expect(screen.getByText(/recorded input/i)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Raw JSON" }));
    expect(screen.getByText(/"result": 0/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Edit input/ }));
    fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify({ args: { value: false } }, null, 2),
    );
  });
  it("keeps a partially available sample distinct from manual input and exposes admission errors", async () => {
    const more = {
      ...draft,
      bindings: [
        ...draft.bindings,
        nodeOutputBinding("python", "args/other", "source", "out", ["missing"]),
      ],
    };
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "old", output: { value: 0 }, error: null } },
    });
    requests.start.mockRejectedValue(new Error("Draft unavailable"));
    render(<NodeDebugPanel {...base} graph={more} />);
    expect(screen.getByRole("button", { name: "Use mapped samples" })).toBeDisabled();
    expect(screen.getByRole("textbox")).toHaveValue("{}");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "[]" } });
    fireEvent.click(button());
    expect(screen.getByRole("alert")).toBeVisible();
    expect(requests.start).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: '{"args":{"other":null}}' } });
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Draft unavailable"));
  });
  it("names a bound map field and preserves a genuine null sample and a terminal output schema without a port", () => {
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "old", output: { value: null }, error: null } },
    });
    render(
      <NodeDataContract
        {...base}
        names={new Map([["source", "Play notes"]])}
        definition={{ ...definition, ports: [port("in", "input", null)] }}
      />,
    );
    expect(screen.getByText("args.value")).toBeVisible();
    expect(screen.getByText("Play notes → out → value")).toBeVisible();
    for (const summary of document.querySelectorAll("[data-mapping-field] details > summary"))
      fireEvent.click(summary);
    expect(screen.getByText("null")).toBeVisible();
    expect(screen.getByText("result")).toBeVisible();
  });
  it("explains model costs, refuses external writes, and hides execution from people without the grant", () => {
    const view = render(
      <NodeDebugPanel {...base} definition={{ ...definition, id: "ai.prompt" }} />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(/provider may charge/);
    view.rerender(
      <NodeDebugPanel {...base} definition={{ ...definition, effect_kind: "write" }} />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(/external system/);
    expect(screen.queryByRole("textbox")).toBeNull();
    view.rerender(<NodeDebugPanel {...base} canDebug={false} />);
    expect(screen.getByRole("note")).toHaveTextContent(/edit and run access/);
  });
  it("shows each binding kind, data samples, bound configuration and the observed output", () => {
    const ref: NodeOutputRef = {
      kind: "node_output",
      node_id: "source",
      port: "out",
      field_path: ["note"],
    };
    const bound = (target_field: string, source: BindingSource): Binding => ({
      target_node_id: "python",
      target_field,
      source,
    });
    const bindings = [
      bound("args/note", {
        kind: "template",
        parts: ["→", ref, { ...ref, field_path: ["count"] }],
      }),
      bound("args/missing", { kind: "template", parts: [{ ...ref, field_path: ["empty"] }] }),
      bound("args/raw~1path", { kind: "literal", value: [] }),
      bound("args/file", {
        kind: "file",
        file_id: "file",
        content_type: "text/plain",
        byte_size: 1,
      }),
      bound("args/table", {
        kind: "table",
        table_id: "table",
        schema_version: 2,
        column_ids: null,
      }),
      bound("code", { ...ref, port: "error", field_path: ["code"] }),
    ];
    useWorkflowEditorStore.setState({
      stepData: {
        source: { runId: "last", output: null, error: { code: "FAIL", message: "failed" } },
        python: { runId: "old", output: { answer: 1 }, error: null },
      },
    });
    render(
      <NodeDataContract
        {...base}
        names={new Map()}
        definition={{
          ...definition,
          config_schema: { type: "object", properties: { code: { type: "string" } } },
        }}
        graph={{
          ...draft,
          nodes: [{ ...source, pinned_output: { note: "OK", count: 0, empty: null } }, script],
          bindings,
        }}
      />,
    );
    for (const summary of document.querySelectorAll("[data-mapping-field] details > summary"))
      fireEvent.click(summary);
    expect(screen.getByText('"→OK0"')).toBeVisible();
    expect(screen.getByText("args.raw/path")).toBeVisible();
    expect(screen.getByText("File reference")).toBeVisible();
    expect(screen.getByText("Table reference")).toBeVisible();
    expect(screen.getByText("Fixed value")).toBeVisible();
    expect(screen.getByText('"FAIL"')).toBeVisible();
    expect(screen.getByText("Recorded output")).toBeVisible();
  });
  it("refuses ineligible steps and dynamic configuration without starting a run", () => {
    const view = render(<NodeDebugPanel {...base} node={{ ...script, disabled: true }} />);
    expect(screen.getByRole("note")).toHaveTextContent(/Enable/);
    view.rerender(<NodeDebugPanel {...base} node={{ ...script, scope_id: "loop" }} />);
    expect(screen.getByRole("note")).toHaveTextContent(/context/);
    view.rerender(<NodeDebugPanel {...base} definition={{ ...definition, id: "other.step" }} />);
    expect(screen.getByRole("note")).toHaveTextContent(/available for model prompts/);
    view.rerender(
      <NodeDebugPanel
        {...base}
        definition={{
          ...definition,
          config_schema: {
            type: "object",
            properties: { code: { type: "string" }, args: { type: "object" } },
          },
        }}
        graph={{
          ...draft,
          bindings: [
            ...draft.bindings,
            nodeOutputBinding("python", "code", "source", "out", ["script"]),
          ],
        }}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent(/configuration from another step/);
    expect(requests.start).not.toHaveBeenCalled();
  });
  it("lets authors replace manual input from a mapped sample and correct structured field refusals", async () => {
    useWorkflowEditorStore.setState({
      stepData: { source: { runId: "old", output: { value: "" }, error: null } },
    });
    requests.start.mockRejectedValue(
      new ApiError(422, "Invalid input", {
        error: {
          code: "WORKFLOW_RUN_INPUT_INVALID",
          message: "Invalid input",
          details: { fields: [{ field: "step.input.args", message: "Enter an object" }] },
        },
      }),
    );
    render(<NodeDebugPanel {...base} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "{" } });
    fireEvent.click(button());
    expect(screen.getByRole("alert")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Use mapped samples" }));
    fireEvent.click(screen.getByRole("button", { name: "Replace test input" }));
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify({ args: { value: "" } }, null, 2),
    );
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("args"));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an object");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "{}" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("keeps sent input readable while fetching run details, retries the read and shows target failure and duration", () => {
    useWorkflowEditorStore.setState({
      directTests: {
        python: {
          input: { args: {} },
          revision: null,
          debugScope: JSON.stringify(["debug-tester", 0, "debug-org", "wf", "python"]),
          status: { kind: "run", id: "debug" },
        },
      },
    });
    requests.read.mockReturnValue({
      ...result("running"),
      run: null,
      nodes: [],
      error: new Error("Connection lost"),
    });
    const view = render(<NodeDebugPanel {...base} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(requests.retry).toHaveBeenCalledOnce();
    requests.read.mockReturnValue({ ...result("running"), run: null, nodes: [] });
    view.rerender(<NodeDebugPanel {...base} />);
    expect(screen.queryByRole("alert")).toBeNull();
    requests.read.mockReturnValue({
      ...result("failed"),
      nodes: [
        {
          node_instance_id: "python",
          scope_path: [],
          error: { code: "TEST_FAILED", message: "No match" },
          output: null,
          started_at: "2026-12-01T10:00:00.000Z",
          ended_at: "2026-12-01T10:00:00.150Z",
        },
      ],
    });
    view.rerender(<NodeDebugPanel {...base} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The step could not complete");
    expect(screen.getByText("TEST_FAILED · No match")).toBeInTheDocument();
    expect(screen.getByText("150 ms")).not.toBeVisible();
    fireEvent.click(screen.getByText(/debug-ru.*2026/));
    expect(screen.getByText("150 ms")).toBeVisible();
  });
  it("distinguishes an unbound required input from a step without inputs or output fields", () => {
    const empty = { ...definition, input_schema: null, output_schema: null, ports: [] };
    const view = render(<NodeDataContract {...base} definition={empty} names={new Map()} />);
    expect(screen.getByText("This step declares no input fields.")).toBeVisible();
    view.rerender(
      <NodeDataContract
        {...base}
        graph={{ ...draft, bindings: [] }}
        names={new Map()}
        definition={{
          ...definition,
          input_schema: {
            type: "object",
            properties: { prompt: { type: "string" } },
            required: ["prompt"],
          },
          output_schema: { type: "object", properties: { structured: { type: "object" } } },
          ports: [],
        }}
      />,
    );
    expect(screen.getByText(/Required/)).toBeVisible();
    expect(screen.getByText("No binding")).toBeVisible();
    expect(screen.getByText("object")).toBeVisible();
  });
  it("keeps unsaved changes from running and discards an accepted request from a closed workflow", async () => {
    const def = {
      ...definition,
      input_schema: {
        type: "object",
        properties: { prompt: { type: "string" } },
        required: ["prompt"],
      },
    };
    useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 1 });
    useWorkflowEditorStore.setState({ isDirty: true });
    let settle!: (run: { id: string }) => void;
    requests.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const view = render(<NodeDebugPanel {...base} definition={def} />);
    expect(button()).toBeDisabled();
    expect(screen.getByText(/Some input samples are missing/)).toBeVisible();
    act(() => useWorkflowEditorStore.setState({ isDirty: false }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: '{"prompt":"ok"}' } });
    fireEvent.click(button());
    view.unmount();
    useWorkflowEditorStore.getState().load({ workflowId: "another", expectedRevision: 4 });
    await act(async () => settle({ id: "from-old-workflow" }));
    expect(useWorkflowEditorStore.getState().directTests).toEqual({});
    expect(useWorkflowEditorStore.getState().watchedRunId).toBeNull();
  });
  it("labels Python's unconstrained result as any even when it has a title and the observed value is text", () => {
    const schema = {
      type: "object",
      properties: {
        result: { title: "Result", description: "The value of the script's last expression" },
        details: { title: "Details", type: "object", properties: { count: { type: "integer" } } },
      },
    };
    useWorkflowEditorStore.setState({
      stepData: { python: { runId: "old", output: { result: "1. Short feedback" }, error: null } },
    });
    render(
      <NodeDataContract
        {...base}
        names={new Map()}
        definition={{
          ...definition,
          output_schema: schema,
          ports: [port("out", "output", schema)],
        }}
      />,
    );
    const declared = screen.getAllByRole("listitem");
    expect(declared.find((row) => within(row).queryByText("result"))).toHaveTextContent("any");
    expect(declared.find((row) => within(row).queryByText("details"))).toHaveTextContent("object");
    expect(screen.getByText("Recorded output")).toBeVisible();
  });
});

it("retries the recorded actual input once using current saved configuration", async () => {
  const key = nodeDebugSessionKey({
    userId: "debug-tester",
    orgId: "debug-org",
    workflowId: "wf",
    nodeId: "python",
  });
  writeNodeDebugSession(key, {
    inputText: '{"args":{"value":"edited-but-not-tested"}}',
    result: {
      runId: "previous",
      input: { args: { value: false } },
      revision: 7,
      configSignature: "old-config",
    },
  });
  useWorkflowEditorStore.getState().seedGraph(draft);
  let resolve!: (value: { id: string }) => void;
  requests.start.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  render(<NodeDebugPanel {...base} />);
  const retry = screen.getByRole("button", { name: "Retry with same input" });
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(requests.start).toHaveBeenCalledExactlyOnceWith({
    workflow_id: "wf",
    mode: "test",
    step: { node_id: "python", input: { args: { value: false } } },
  });
  await act(async () => resolve({ id: "new-run" }));
  expect(readNodeDebugSession(key).session.result?.runId).toBe("new-run");
  expect(readNodeDebugSession(key).session.result?.revision).toBe(9);
});

it("returns a restored run's input to the form when the current schema rejects retry", () => {
  const key = nodeDebugSessionKey({
    userId: "debug-tester",
    orgId: "debug-org",
    workflowId: "wf",
    nodeId: "python",
  });
  const actualInput = { args: { value: false } };
  writeNodeDebugSession(key, {
    inputText: '{"args":"a different untested draft"}',
    fieldDrafts: { "args.value": "{" },
    result: {
      runId: "previous",
      input: actualInput,
      revision: 7,
      configSignature: "older-schema",
    },
  });
  useWorkflowEditorStore.getState().seedGraph(draft);
  render(
    <NodeDebugPanel
      {...base}
      definition={{
        ...definition,
        input_schema: {
          type: "object",
          properties: { args: { type: "string" } },
          required: ["args"],
        },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry with same input" }));
  expect(button()).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("args");
  expect(screen.getByRole("alert")).toHaveTextContent("Enter text.");
  fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
  expect(screen.getByRole("textbox")).toHaveValue(JSON.stringify(actualInput, null, 2));
  const session = readNodeDebugSession(key).session;
  expect(session.inputText).toBe(JSON.stringify(actualInput, null, 2));
  expect(session.fieldDrafts).toEqual({});
  expect(session.result).toBeUndefined();
  expect(useWorkflowEditorStore.getState().directTests.python).toBeUndefined();
  expect(requests.start).not.toHaveBeenCalled();
});

it("requires explicit replacement for a recorded empty input and preserves edits when the source changes", () => {
  requests.stepInput = {};
  requests.selectedSampleId = "empty-node-sample";
  render(<NodeDebugPanel {...base} />);
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: '{"args":{"value":"manual"}}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Choose recorded source" }));
  expect(screen.getByRole("textbox")).toHaveValue('{"args":{"value":"manual"}}');
  fireEvent.click(screen.getByRole("button", { name: "Use mapped samples" }));
  expect(screen.getByRole("textbox")).toHaveValue('{"args":{"value":"manual"}}');
  fireEvent.click(screen.getByRole("button", { name: "Keep current input" }));
  fireEvent.click(screen.getByRole("button", { name: "Use mapped samples" }));
  fireEvent.click(screen.getByRole("button", { name: "Replace test input" }));
  expect(screen.getByRole("textbox")).toHaveValue("{}");
  expect(requests.start).not.toHaveBeenCalled();
});

it("unlocks preview application after choosing an authorized source from the input/output pane", () => {
  requests.sampleRefused = true;
  requests.selectedSampleId = "denied";
  const surfaces = () => (
    <>
      <div data-testid="debug">
        <NodeDebugPanel {...base} />
      </div>
      <div data-testid="contract">
        <NodeDataContract {...base} names={new Map()} />
      </div>
    </>
  );
  const view = render(surfaces());
  requests.sampleRefused = false;
  useWorkflowEditorStore.setState({
    stepData: { source: { runId: "chosen-source", output: { value: "allowed" }, error: null } },
  });
  fireEvent.click(
    within(screen.getByTestId("contract")).getByRole("button", { name: "Choose recorded source" }),
  );
  view.rerender(surfaces());
  expect(
    within(screen.getByTestId("debug")).getByRole("button", { name: "Use mapped samples" }),
  ).toBeEnabled();
  expect(requests.start).not.toHaveBeenCalled();
});
