import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import type { Binding, BindingSource, NodeOutputRef } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { graph, makeDefinition, node, nodeOutputBinding, port } from "../validation/fixtures";
import { NodeDataContract } from "./node-data-contract";
import { NodeDebugPanel } from "./node-debug-panel";

const requests = vi.hoisted(() => ({
  start: vi.fn(),
  read: vi.fn(),
  retry: vi.fn(),
  cancel: vi.fn(),
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRuns: () => ({ start: { mutateAsync: requests.start } }),
  useWorkflowRun: (id: string) => requests.read(id),
}));
vi.mock("@/components/providers/currency-provider", () => ({
  useMoney: () => ({ runCost: (cost: number) => String(cost) }),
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
      status,
      started_at: "2026-12-01T10:00:00Z",
      ended_at: "2026-12-01T10:00:01Z",
      spent_cost: 0,
      cost_is_partial: false,
      error: null,
    },
    nodes: [{ node_instance_id: script.id, scope_path: [], output: { result: 0 }, error: null }],
    cancel: { isPending: false, mutate: requests.cancel },
    refetch: requests.retry,
    error: null,
  };
}
afterEach(() => {
  vi.clearAllMocks();
  useWorkflowEditorStore.getState().teardown();
});

describe("isolated node debugger", () => {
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
    expect(screen.getByText(/draft has changed/i)).toBeVisible();
    expect(screen.getByText(/"result": 0/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Edit input/ }));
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
    expect(screen.getByText('"→OK0"')).toBeVisible();
    expect(screen.getByText("args.raw/path")).toBeVisible();
    expect(screen.getByText("File reference")).toBeVisible();
    expect(screen.getByText("Table reference")).toBeVisible();
    expect(screen.getByText("Fixed value")).toBeVisible();
    expect(screen.getByText('"FAIL"')).toBeVisible();
    expect(screen.getByText("Last observed output")).toBeVisible();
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
    expect(screen.getByRole("textbox")).toHaveValue(
      JSON.stringify({ args: { value: "" } }, null, 2),
    );
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByText(/step.input.args.*Enter an object/)).toBeVisible());
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "{}" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("keeps sent input readable while fetching run details, retries the read and shows target failure and duration", () => {
    useWorkflowEditorStore.setState({
      directTests: {
        python: { input: { args: {} }, revision: null, status: { kind: "run", id: "debug" } },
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
    expect(screen.getByRole("alert")).toHaveTextContent("TEST_FAILED · No match");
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
    expect(screen.getByText("1. Short feedback")).toBeVisible();
  });
});
