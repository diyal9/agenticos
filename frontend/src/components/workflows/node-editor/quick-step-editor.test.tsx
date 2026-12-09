import { act, fireEvent, render as renderView, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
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
