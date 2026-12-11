import {
  act,
  fireEvent,
  render as renderView,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactElement } from "react";
import type { NodeForm } from "../property-panel/node-form";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { DEBUG_ECHO, graph, node, nodeOutputBinding } from "../validation/fixtures";
import { QuickStepEditor } from "./quick-step-editor";

function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderView(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

vi.mock("../property-panel/code-editor", () => ({
  CodeEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Python" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("../property-panel/node-form", () => ({
  NodeForm: ({ node, compact, updateNodeConfig }: ComponentProps<typeof NodeForm>) => (
    <div data-testid="full-node-form" data-compact={compact}>
      <button
        onClick={() =>
          updateNodeConfig(node.id, { ...node.config, instructions: "Changed instructions" })
        }
      >
        Change instructions
      </button>
      <button onClick={() => updateNodeConfig(node.id, { ...node.config })}>
        Keep instructions
      </button>
      <button onClick={() => updateNodeConfig(node.id, { temperature: 0.5 })}>
        Change another setting
      </button>
    </div>
  ),
}));
vi.mock("./email-account-setup", () => ({ EmailAccountSetup: () => <p>Email account setup</p> }));
vi.mock("./langfuse-prompt", () => ({ LangfusePrompt: () => <p>Linked prompt settings</p> }));
vi.mock("../use-app-connections", () => ({ useMcpAppStep: () => null }));
afterEach(() => useWorkflowEditorStore.getState().teardown());

it("shows sources and consumers, updates Python, and shows the selected step contract", async () => {
  const script = node("script", "code.python.simple", { code: "2", max_memory_mb: 32 });
  const draft = graph({
    entry: "input",
    nodes: [
      { ...node("input", "debug.echo"), label: "Source note" },
      script,
      { ...node("end", "debug.echo"), label: "Delivered answer" },
    ],
    bindings: [
      nodeOutputBinding("script", "args/notes", "input", "out", ["value"]),
      nodeOutputBinding("end", "text", "script", "out", ["result"]),
    ],
  });
  const store = useWorkflowEditorStore.getState();
  store.seedGraph(draft);
  useWorkflowEditorStore.setState({ workflowId: "wf-quick" });
  const props = {
    graph: draft,
    node: script,
    catalog: [DEBUG_ECHO, { ...DEBUG_ECHO, id: "code.python.simple", name: "Python" }],
    problems: [],
    onExpand: vi.fn(),
    onClose: vi.fn(),
  };
  render(<QuickStepEditor {...props} />);
  expect(screen.getByText("Source note")).toBeVisible();
  expect(screen.getByText("Delivered answer")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Python" }), { target: { value: "3" } });
  expect(useWorkflowEditorStore.getState().graph?.nodes[1]?.config).toEqual({
    code: "3",
    max_memory_mb: 32,
  });
  await userEvent.click(screen.getByRole("tab", { name: "Inputs & outputs" }));
  expect(screen.getByRole("heading", { name: "Input" })).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Debug step" }));
  expect(
    screen.getByText("Debugging requires edit and run access to this workflow."),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Run this step only" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open full editor" }));
  expect(props.onExpand).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(props.onClose).toHaveBeenCalledOnce();
});

it("explains when a saved step has no matching catalog version", () => {
  const saved = node("legacy", "retired.action");
  render(
    <QuickStepEditor
      node={saved}
      graph={graph({ entry: saved.id, nodes: [saved] })}
      catalog={[]}
      problems={[]}
      onClose={vi.fn()}
      onExpand={vi.fn()}
    />,
  );
  expect(screen.getByText("This node's type is not in the catalog.")).toBeVisible();
  expect(screen.queryByRole("tab", { name: "Debug step" })).toBeNull();
});

it("keeps the debug tab mounted while expanding and offers advanced settings in the workspace", async () => {
  const saved = node("inspect", "debug.echo");
  const draft = graph({ entry: "source", nodes: [node("source", "debug.echo"), saved] });
  useWorkflowEditorStore.getState().seedGraph(draft);
  useWorkflowEditorStore.setState({ workflowId: "wf-inspect" });
  const view = render(
    <QuickStepEditor
      node={saved}
      graph={draft}
      catalog={[DEBUG_ECHO]}
      problems={[]}
      onExpand={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await userEvent.click(screen.getByRole("tab", { name: "Debug step" }));
  const debug = screen.getByText("Debugging requires edit and run access to this workflow.");
  act(() => useWorkflowEditorStore.getState().editNode(saved.id));
  expect(view.container.querySelector("[data-quick-editor]")).toHaveAttribute(
    "data-expanded",
    "true",
  );
  expect(screen.getByRole("tab", { name: "Debug step" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("Debugging requires edit and run access to this workflow.")).toBe(debug);
  act(() => useWorkflowEditorStore.getState().editNode(null));
  expect(screen.getByText("Debugging requires edit and run access to this workflow.")).toBe(debug);
  await userEvent.click(screen.getByRole("tab", { name: "Settings" }));
  expect(screen.getByLabelText("Run this step")).toBeEnabled();
  const notes = screen.getByLabelText("Note");
  fireEvent.change(notes, { target: { value: "Keep the source reference" } });
  fireEvent.blur(notes);
  expect(useWorkflowEditorStore.getState().graph?.nodes[1]?.notes).toBe(
    "Keep the source reference",
  );
  await userEvent.click(screen.getByRole("button", { name: "Pinned test output" }));
  expect(screen.getByRole("button", { name: "Set test data" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Test step" })).toBeNull();
});

it("resizes by keyboard and expands the complete form with source bindings", () => {
  const saved = node("bound", "debug.echo");
  const draft = graph({
    entry: "source",
    nodes: [node("source", "debug.echo"), saved],
    bindings: [nodeOutputBinding(saved.id, "value", "source", "out", ["value"])],
  });
  useWorkflowEditorStore.getState().seedGraph(draft);
  render(
    <QuickStepEditor
      node={saved}
      graph={draft}
      catalog={[DEBUG_ECHO]}
      problems={[]}
      onExpand={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  const handle = screen.getByRole("separator", { name: "Editor width" });
  const before = Number(handle.getAttribute("aria-valuenow"));
  fireEvent.keyDown(handle, { key: "Enter" });
  expect(handle).toHaveAttribute("aria-valuenow", String(before));
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(handle).toHaveAttribute("aria-valuenow", String(before + 40));
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(handle).toHaveAttribute("aria-valuenow", String(before));
  act(() => useWorkflowEditorStore.getState().editNode(saved.id));
  expect(screen.getByTestId("full-node-form")).toHaveAttribute("data-compact", "false");
  fireEvent.click(screen.getByText("Upstream preview"));
  expect(screen.getByRole("heading", { name: "Input" })).toBeVisible();
});

it.each(["ai.prompt", "email.send", "mcp.call"])(
  "retains specialized configuration and updates %s through the complete form",
  (id) => {
    const saved = node("special", id, {
      instructions: "Original instructions",
      langfuse_prompt: { name: "linked" },
    });
    const draft = graph({ entry: saved.id, nodes: [saved] });
    useWorkflowEditorStore.getState().seedGraph(draft);
    useWorkflowEditorStore.setState({ workflowId: "wf-special" });
    render(
      <QuickStepEditor
        node={saved}
        graph={draft}
        catalog={[{ ...DEBUG_ECHO, id }]}
        problems={[]}
        onExpand={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    if (id === "ai.prompt") expect(screen.getByText("Linked prompt settings")).toBeVisible();
    if (id === "email.send") expect(screen.getByText("Email account setup")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Keep instructions" }));
    expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config.langfuse_prompt).toEqual({
      name: "linked",
    });
    fireEvent.click(screen.getByRole("button", { name: "Change instructions" }));
    expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config).toEqual({
      instructions: "Changed instructions",
      langfuse_prompt: undefined,
    });
    fireEvent.click(screen.getByRole("button", { name: "Change another setting" }));
    expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config).toEqual({ temperature: 0.5 });
  },
);

it("keeps save state and a preparation action available without starting a run", async () => {
  const saved = node("prepare", "debug.echo");
  const draft = graph({ entry: saved.id, nodes: [saved] });
  useWorkflowEditorStore.getState().seedGraph(draft);
  useWorkflowEditorStore.setState({ workflowId: "wf-prepare", isDirty: false });
  const view = render(
    <QuickStepEditor
      canDebug
      node={saved}
      graph={draft}
      catalog={[DEBUG_ECHO]}
      problems={[]}
      onClose={vi.fn()}
      onExpand={vi.fn()}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Saved");
  act(() => useWorkflowEditorStore.getState().markDirty());
  expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
  expect(view.container.querySelector("[data-node-editor-actions]")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Prepare node test" }));
  expect(screen.getByRole("tab", { name: "Debug step" })).toHaveAttribute("aria-selected", "true");
  await waitFor(() => expect(screen.getByRole("tab", { name: "Debug step" })).toHaveFocus());
  expect(
    screen.getByText(
      "Isolated execution is available for model prompts, simple Python and workflow outputs.",
    ),
  ).toBeVisible();
  expect(useWorkflowEditorStore.getState().directTests).toEqual({});
  expect(view.container.querySelector("[data-node-editor-actions]")).toBeNull();
});

it("keeps configuration problems scoped to the selected node in the editor footer", () => {
  const selected = node("selected", "debug.echo");
  const draft = graph({ entry: selected.id, nodes: [selected] });
  useWorkflowEditorStore.getState().seedGraph(draft);
  render(
    <QuickStepEditor
      node={selected}
      graph={draft}
      catalog={[DEBUG_ECHO]}
      problems={[
        {
          nodeId: selected.id,
          edgeId: null,
          field: null,
          code: "unreachable-node",
          message: "Selected step problem",
        },
        {
          nodeId: "other",
          edgeId: null,
          field: null,
          code: "unreachable-node",
          message: "Another step problem",
        },
      ]}
      onExpand={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect(screen.getByText("1 problem")).toBeVisible();
  expect(screen.queryByText("2 problems")).toBeNull();
});

it.each([true, false])(
  "keeps expanded script editing responsive with catalog=%s",
  async (known) => {
    let width = 1000;
    let notify: (() => void) | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => ({
        width,
        height: 600,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 600,
        toJSON: () => ({}),
      }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const script = node("split-script", "code.python.simple", { code: "2" });
    const draft = graph({ entry: script.id, nodes: [script] });
    useWorkflowEditorStore.getState().seedGraph(draft);
    act(() => useWorkflowEditorStore.getState().editNode(script.id));
    const view = render(
      <QuickStepEditor
        activeTab="debug"
        node={script}
        graph={draft}
        catalog={known ? [{ ...DEBUG_ECHO, id: script.definition_id, name: "Python" }] : []}
        problems={[]}
        onClose={vi.fn()}
        onExpand={vi.fn()}
      />,
    );
    try {
      const pane = await screen.findByRole("region", { name: "Script and debugger" });
      fireEvent.change(within(pane).getByLabelText("Python"), { target: { value: "3" } });
      expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config.code).toBe("3");
      width = 500;
      act(() => {
        notify?.();
      });
      expect(screen.queryByRole("region", { name: "Script and debugger" })).toBeNull();
      expect(observe).toHaveBeenCalled();
    } finally {
      view.unmount();
      bounds.mockRestore();
      vi.unstubAllGlobals();
    }
    expect(disconnect).toHaveBeenCalled();
  },
);
