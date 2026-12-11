import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import type { WorkflowRunRead } from "@/lib/workflows/types";
import type { useNodeDebugSamples } from "@/hooks/use-node-debug-session";
import {
  nodeDebugConfigSignature,
  type NodeDebugResultSnapshot,
} from "@/lib/workflows/debug-session";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { graph, makeDefinition, node, nodeOutputBinding } from "../validation/fixtures";
import { NodeDebugSources } from "./node-debug-sources";
import { NodeOutputPreview } from "./node-output-preview";
import { NodeObservedOutput } from "./node-observed-output";
import { NodeDebugResult } from "./node-debug-result";
import { NodeDataContract } from "./node-data-contract";

const state = vi.hoisted(() => ({
  read: vi.fn(),
  samples: vi.fn(),
  clear: vi.fn(),
  source: vi.fn(),
  retry: vi.fn(),
  more: vi.fn(),
  cancel: vi.fn(),
  session: {
    sourceRunId: undefined as string | undefined,
    result: undefined as NodeDebugResultSnapshot | undefined,
  },
}));
vi.mock("@/hooks/use-node-debug-run", () => ({ useNodeDebugRun: () => state.read() }));
vi.mock("@/hooks/use-node-debug-session", () => ({
  useNodeDebugSession: () => ({
    session: state.session,
    clear: state.clear,
    setSourceRunId: state.source,
  }),
  useNodeDebugSamples: () => state.samples(),
}));
vi.mock("@/components/providers/currency-provider", () => ({
  useMoney: () => ({ runCost: () => "0" }),
}));
vi.mock("@/components/chat/markdown-content", () => ({
  MarkdownContent: ({ content, inertImages }: { content: string; inertImages?: boolean }) => (
    <div data-inert={String(inertImages)}>{content}</div>
  ),
}));
vi.mock("./data-view", () => ({
  DataView: ({ value }: { value: unknown }) => <pre>{JSON.stringify(value)}</pre>,
  DeclaredOutput: () => null,
}));
vi.mock("@/components/ui", async (original) => {
  const actual = await original<typeof import("@/components/ui")>();
  return {
    ...actual,
    Select: ({
      children,
      onValueChange,
      disabled,
      value,
    }: {
      children: ReactNode;
      onValueChange: (value: string) => void;
      disabled?: boolean;
      value?: string;
    }) => (
      <select
        aria-label="sample-selector"
        disabled={disabled}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      >
        {children}
      </select>
    ),
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
    SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
      <option value={value}>{children}</option>
    ),
  };
});
const step = node("python", "code.python.simple");
const definition = makeDefinition({
  id: step.definition_id,
  input_schema: { type: "object", properties: { args: { type: "object" } } },
});
const draft = graph({
  entry: step.id,
  nodes: [step],
  bindings: [nodeOutputBinding(step.id, "args/notes", "source", "out", ["notes"])],
});
const snapshot = graph({
  entry: step.id,
  nodes: [step],
  bindings: [
    { target_node_id: step.id, target_field: "args", source: { kind: "literal", value: {} } },
  ],
});
function recordedRun(fields: Partial<WorkflowRunRead> = {}): WorkflowRunRead {
  return {
    id: "observed-run",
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
    root_run_id: "observed-run",
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    tested_step: { node_id: step.id, label: null, definition_id: step.definition_id },
    can_cancel: true,
    created_at: "2026-12-01T00:00:00Z",
    started_at: null,
    ended_at: null,
    ...fields,
  };
}
function result() {
  return {
    run: recordedRun(),
    nodes: [
      { node_instance_id: step.id, scope_path: [], output: { text: "readable" }, error: null },
    ],
    graph: snapshot,
    error: null,
    refetch: state.retry,
    cancel: { mutate: state.cancel, isPending: false, error: null },
  };
}
type DebugSamples = ReturnType<typeof useNodeDebugSamples>;
function samples(): DebugSamples {
  return {
    stepInput: null,
    runs: [],
    run: null,
    selectedRunId: null,
    data: {},
    isLoading: false,
    error: null,
    refused: false,
    refetch: state.retry,
    hasMore: false,
    loadingMore: false,
    loadMore: state.more,
  };
}
const props = {
  onRetry: vi.fn(),
  retryDisabled: false,
  runId: "observed-run",
  workflowId: "wf",
  node: step,
  graph: draft,
  definition,
  input: { args: {} },
  revision: 3,
  configSignature: nodeDebugConfigSignature(step, draft),
  onAgain: vi.fn(),
  onUnavailable: vi.fn(),
};
beforeEach(() => {
  vi.clearAllMocks();
  state.session = { sourceRunId: undefined, result: undefined };
  state.read.mockReturnValue(result());
  state.samples.mockReturnValue(samples());
  useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 3 });
});

describe("debug recorded data views", () => {
  it("returns to configuration without clearing the result or retrying execution", () => {
    const edit = vi.fn();
    const again = vi.fn();
    const view = render(<NodeDebugResult {...props} onAgain={again} onEditConfig={edit} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit configuration" }));
    expect(edit).toHaveBeenCalledOnce();
    expect(again).not.toHaveBeenCalled();
    expect(screen.getByText("readable")).toBeVisible();
    view.rerender(
      <NodeDebugResult
        {...props}
        onAgain={again}
        onEditConfig={edit}
        node={{ ...step, config: { code: "repaired" } }}
      />,
    );
    expect(screen.getByText("Historical configuration")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Edit input/ }));
    expect(again).toHaveBeenCalledWith({ args: {} });
    expect(edit).toHaveBeenCalledOnce();
  });

  it("identifies real and test sample runs, loads older sources and retries read errors", () => {
    const source = vi.fn();
    const data: DebugSamples = {
      ...samples(),
      runs: [
        recordedRun({ id: "real-source", mode: "real", status: "cancelled" }),
        recordedRun({
          id: "test-source",
          mode: "test",
          status: "failed",
          created_at: null,
          started_at: null,
        }),
      ],
      selectedRunId: "real-source",
      hasMore: true,
      error: new Error("network"),
    };
    const view = render(<NodeDebugSources samples={data} onSource={source} disabled={false} />);
    expect(screen.getByRole("option", { name: /real-sou.*Published.*Cancelled/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /test-sou.*Draft.*Failed.*—/ })).toBeVisible();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "test-source" } });
    expect(source).toHaveBeenCalledWith("test-source");
    fireEvent.click(screen.getByRole("button", { name: "More run history" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry reading" }));
    expect(state.more).toHaveBeenCalledOnce();
    expect(state.retry).toHaveBeenCalledOnce();
    view.rerender(
      <NodeDebugSources
        samples={{ ...data, refused: true, loadingMore: true }}
        onSource={source}
        disabled
      />,
    );
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "More run history" })).toBeDisabled();
    view.rerender(
      <NodeDebugSources
        samples={{ ...data, selectedRunId: null }}
        onSource={source}
        disabled={false}
      />,
    );
  });
  it("shows loading without a source and describes unavailable source errors", () => {
    const view = render(
      <NodeDebugSources
        samples={{ ...samples(), isLoading: true }}
        onSource={state.source}
        disabled={false}
      />,
    );
    expect(screen.getByText(/Loading samples/)).toBeVisible();
    view.rerender(
      <NodeDebugSources
        samples={{ ...samples(), error: new Error("denied"), refused: true }}
        onSource={state.source}
        disabled={false}
      />,
    );
    expect(screen.getByRole("alert")).toBeVisible();
  });
  it("renders text, result strings, structure, stdout and reversible raw JSON without loading external media", () => {
    const view = render(<NodeOutputPreview value={{ text: "# Title", stdout: "print line" }} />);
    expect(screen.getByText("# Title")).toHaveAttribute("data-inert", "true");
    expect(screen.getByText("print line")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Raw JSON" }));
    expect(screen.getByText(/"stdout":/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));
    view.rerender(<NodeOutputPreview value={{ result: "fallback prose", stdout: "" }} />);
    expect(screen.getByText("fallback prose")).toBeVisible();
    view.rerender(<NodeOutputPreview value={{ result: 0, stdout: 4 }} />);
    expect(screen.getByText('{"result":0,"stdout":4}')).toBeVisible();
  });
  it("keeps observed output private until authorized and handles transient reads", () => {
    state.read.mockReturnValue({ ...result(), run: null, graph: null, nodes: [], error: null });
    const view = render(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.queryByText("readable")).toBeNull();
    state.read.mockReturnValue({ ...result(), run: null, error: new Error("network") });
    view.rerender(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.getByText(/Could not read the recorded data/)).toBeVisible();
    state.read.mockReturnValue({ ...result(), error: new ApiError(403, "denied") });
    view.rerender(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.getByText(/previous result is unavailable/)).toBeVisible();
    state.read.mockReturnValue({ ...result(), run: { ...result().run, workflow_id: "foreign" } });
    view.rerender(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.queryByText("readable")).toBeNull();
  });
  it("marks observed outputs historical by snapshot or authored mapping, while distinguishing missing output from failure", () => {
    state.session.result = {
      runId: "observed-run",
      input: {},
      revision: 3,
      configSignature: nodeDebugConfigSignature(step, draft),
    };
    const view = render(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.getByText("readable")).toBeVisible();
    expect(screen.queryByText("Historical configuration")).toBeNull();
    view.rerender(
      <NodeObservedOutput
        workflowId="wf"
        node={{ ...step, config: { code: "new", second: 0 } }}
        graph={draft}
        runId="observed-run"
      />,
    );
    expect(screen.getByText("Historical configuration")).toBeVisible();
    state.read.mockReturnValue({
      ...result(),
      graph: null,
      nodes: [],
      run: { ...result().run, created_at: null, started_at: null },
    });
    view.rerender(
      <NodeObservedOutput
        workflowId="wf"
        node={step}
        graph={{ ...draft, bindings: [] }}
        runId="observed-run"
      />,
    );
    expect(screen.getByText("Historical configuration")).toBeVisible();
    state.session.result = undefined;
    state.read.mockReturnValue({
      ...result(),
      nodes: [
        {
          node_instance_id: step.id,
          scope_path: [],
          output: null,
          error: { code: "FAIL", message: "error" },
        },
      ],
    });
    view.rerender(
      <NodeObservedOutput workflowId="wf" node={step} graph={draft} runId="observed-run" />,
    );
    expect(screen.getByText(/failed without output/i)).toBeVisible();
  });
  it("clears a refused restored sample pointer only once in the I/O contract", () => {
    state.session.sourceRunId = "forbidden";
    state.samples.mockReturnValue({ ...samples(), refused: true });
    const view = render(
      <NodeDataContract node={step} graph={draft} definition={definition} names={new Map()} />,
    );
    expect(state.clear).toHaveBeenCalledOnce();
    view.rerender(
      <NodeDataContract node={step} graph={draft} definition={definition} names={new Map()} />,
    );
    expect(state.clear).toHaveBeenCalledOnce();
  });
  it("recovers a known missing mapped key from samples without overwriting manual falsy input", () => {
    state.read.mockReturnValue({
      ...result(),
      graph: {
        ...snapshot,
        bindings: [
          {
            target_node_id: step.id,
            target_field: "args",
            source: { kind: "literal", value: { count: 0 } },
          },
        ],
      },
      nodes: [
        {
          node_instance_id: step.id,
          scope_path: [],
          output: null,
          error: { code: "PYTHON_ERROR", message: "KeyError: 'notes'" },
        },
      ],
    });
    render(<NodeDebugResult {...props} mappedSample={{ args: { notes: "sample", count: 10 } }} />);
    fireEvent.click(screen.getByRole("button", { name: /Fill missing/ }));
    expect(props.onAgain).toHaveBeenCalledWith(
      { args: { count: 0, notes: "sample" } },
      "args.notes",
    );
  });
  it("retries a result read error, supports a result with no draft revision and never guesses an unknown code location", () => {
    state.read.mockReturnValue({
      ...result(),
      error: new Error("read failed"),
      graph: null,
      nodes: [],
      run: {
        ...result().run,
        created_at: null,
        started_at: null,
        error: { code: "OTHER", message: "Unexpected failure" },
      },
    });
    render(<NodeDebugResult {...props} revision={null} configSignature="" />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.retry).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /Edit input/ }));
    expect(props.onAgain).toHaveBeenCalledWith(props.input);
  });
  it("rejects wrong node, wrong workflow and non-strict result graphs", () => {
    const view = render(<NodeDebugResult {...props} />);
    for (const data of [
      { ...result(), run: { ...result().run, workflow_id: "foreign" } },
      { ...result(), run: { ...result().run, tested_step: null } },
      { ...result(), graph: { ...snapshot, nodes: [] } },
      { ...result(), graph: { ...snapshot, entry_node_id: "other" } },
    ]) {
      state.read.mockReturnValue(data);
      view.rerender(<NodeDebugResult {...props} />);
      expect(screen.getByText(/previous result is unavailable/)).toBeVisible();
    }
    expect(props.onUnavailable).toHaveBeenCalled();
  });
});

it("exposes the recorded native error before raw details and retries only actual recorded input", () => {
  state.read.mockReturnValue({
    ...result(),
    run: recordedRun({
      status: "failed",
      error: { code: "PYTHON_ERROR", message: "ZeroDivisionError: division by zero" },
    }),
  });
  const retry = vi.fn();
  render(<NodeDebugResult {...props} onRetry={retry} />);
  expect(screen.getByRole("alert")).toHaveTextContent("ZeroDivisionError: division by zero");
  expect(screen.getByText("ZeroDivisionError: division by zero")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry with same input" }));
  expect(retry).toHaveBeenCalledExactlyOnceWith({ args: {} });
});
