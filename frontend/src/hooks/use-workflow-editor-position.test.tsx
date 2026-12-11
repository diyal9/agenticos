import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { graph, node } from "@/components/workflows/validation/fixtures";
import { readEditorPosition, useWorkflowEditorPosition } from "./use-workflow-editor-position";

const draft = graph({ entry: "script", nodes: [node("script", "code.python.simple")] });
const key = "agenticos:editor-position:v1:owner:org:wf";
beforeEach(() => {
  sessionStorage.clear();
  useAuthStore.setState({
    isAuthenticated: true,
    sessionOwnerId: "owner",
    sessionGeneration: 0,
    user: null,
  });
  useOrgStore.setState({ activeOrgId: "org" });
  useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 1 });
  useWorkflowEditorStore.getState().seedGraph(draft);
});

it("restores the selected debug tab and expanded view without dirtying the graph", async () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  await waitFor(() => expect(view.result.current.quickId).toBe("script"));
  expect(view.result.current.tab).toBe("debug");
  expect(useWorkflowEditorStore.getState().editingNodeId).toBe("script");
  expect(useWorkflowEditorStore.getState().selection.nodeIds).toEqual(["script"]);
  expect(useWorkflowEditorStore.getState().isDirty).toBe(false);
  act(() => {
    view.result.current.setQuickId(null);
    useWorkflowEditorStore.getState().editNode(null);
  });
  expect(readEditorPosition(key)?.nodeId).toBeNull();
  view.unmount();
  const restored = renderHook(() => useWorkflowEditorPosition(draft, false));
  expect(restored.result.current.quickId).toBeNull();
});

it("clears removed nodes and does not resurrect them when the graph changes again", () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
  const view = renderHook(({ value }) => useWorkflowEditorPosition(value, false), {
    initialProps: { value: draft },
  });
  view.rerender({ value: { ...draft, nodes: [] } });
  expect(view.result.current.quickId).toBeNull();
  expect(useWorkflowEditorStore.getState().editingNodeId).toBeNull();
  view.rerender({ value: draft });
  expect(view.result.current.quickId).toBeNull();
});

it("separates tenants and clears positions after explicit authentication loss", () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  act(() => useOrgStore.setState({ activeOrgId: "other" }));
  expect(view.result.current.quickId).toBeNull();
  act(() =>
    useAuthStore.setState({ isAuthenticated: false, sessionOwnerId: null, sessionGeneration: 1 }),
  );
  expect(sessionStorage.getItem(key)).toBeNull();
});

it("ignores corrupt records, stale nodes and read-only version views", () => {
  sessionStorage.setItem(key, "bad");
  expect(readEditorPosition(key)).toBeNull();
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "deleted", tab: "debug", expanded: true }));
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  expect(view.result.current.quickId).toBeNull();
  view.unmount();
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
  const readonly = renderHook(() => useWorkflowEditorPosition(draft, true));
  expect(readonly.result.current.quickId).toBeNull();
});

it("does not reset an explicitly inspected read-only run node", () => {
  useWorkflowEditorStore.getState().editNode("script");
  renderHook(() => useWorkflowEditorPosition(draft, true));
  expect(useWorkflowEditorStore.getState().editingNodeId).toBe("script");
});

it("falls back to configuration when debugging permission is absent", () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: false }));
  const view = renderHook(() => useWorkflowEditorPosition(draft, false, false));
  expect(view.result.current.tab).toBe("config");
});

it("clears an editor position when draft replacement resets its selection", () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  act(() => {
    useWorkflowEditorStore.getState().setSelection({ nodeIds: [], edgeIds: [] });
    useWorkflowEditorStore.getState().editNode(null);
  });
  expect(view.result.current.quickId).toBeNull();
  expect(readEditorPosition(key)?.nodeId).toBeNull();
});

it("remembers explicit node and tab changes, ignores unknown tabs and restores the compact view", () => {
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  act(() => {
    useWorkflowEditorStore.getState().setSelection({ nodeIds: ["script"], edgeIds: [] });
    view.result.current.setQuickId("script");
  });
  act(() => view.result.current.setTab("io"));
  expect(readEditorPosition(key)).toEqual({ nodeId: "script", tab: "io", expanded: false });
  act(() => view.result.current.setTab("not-a-tab"));
  expect(view.result.current.tab).toBe("io");
  act(() => view.result.current.setQuickId("script"));
  expect(view.result.current.tab).toBe("io");
  view.unmount();
  // A browser reload creates a newly loaded editor store, unlike remounting a canvas with an explicit selection.
  useWorkflowEditorStore.getState().load({ workflowId: "wf", expectedRevision: 1 });
  useWorkflowEditorStore.getState().seedGraph(draft);
  const restored = renderHook(() => useWorkflowEditorPosition(draft, false));
  expect(restored.result.current.quickId).toBe("script");
  expect(restored.result.current.tab).toBe("io");
  expect(useWorkflowEditorStore.getState().editingNodeId).toBeNull();
});

it("waits for graph loading and safely ignores structurally invalid records", () => {
  sessionStorage.setItem(key, JSON.stringify({ nodeId: 2, tab: "debug", expanded: true }));
  expect(readEditorPosition(key)).toBeNull();
  renderHook(() => useWorkflowEditorPosition(null, false));
  expect(useWorkflowEditorStore.getState().selection.nodeIds).toEqual([]);
});

it("keeps editing usable when browser position storage is refused", () => {
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  try {
    const view = renderHook(() => useWorkflowEditorPosition(draft, false));
    expect(view.result.current.quickId).toBeNull();
    act(() => {
      useWorkflowEditorStore.getState().setSelection({ nodeIds: ["script"], edgeIds: [] });
      view.result.current.setQuickId("script");
    });
    expect(view.result.current.quickId).toBe("script");
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

it.each([
  null,
  { nodeId: null, tab: "config", expanded: false },
  { nodeId: "script", tab: "debug", expanded: true },
  { nodeId: "stale", tab: "debug", expanded: true },
])("keeps an explicit canvas selection when the saved position is %j", (saved) => {
  if (saved) sessionStorage.setItem(key, JSON.stringify(saved));
  useWorkflowEditorStore.getState().setSelection({ nodeIds: ["script"], edgeIds: [] });
  const view = renderHook(() => useWorkflowEditorPosition(draft, false));
  expect(useWorkflowEditorStore.getState().selection.nodeIds).toEqual(["script"]);
  expect(view.result.current.quickId).toBeNull();
  expect(useWorkflowEditorStore.getState().editingNodeId).toBeNull();
});

it.each([
  { scopePath: ["loop"] },
  { revealNodeId: "script" },
  { selection: { nodeIds: [], edgeIds: ["wire"] } },
  { editingNodeId: "script" },
])(
  "preserves explicit navigation state %j rather than applying remembered inspector",
  (initial) => {
    sessionStorage.setItem(key, JSON.stringify({ nodeId: "script", tab: "debug", expanded: true }));
    useWorkflowEditorStore.setState(initial);
    renderHook(() => useWorkflowEditorPosition(draft, false));
    for (const [field, value] of Object.entries(initial))
      expect(
        useWorkflowEditorStore.getState()[
          field as keyof ReturnType<typeof useWorkflowEditorStore.getState>
        ],
      ).toEqual(value);
  },
);

it("leaves an initial loop scope untouched without any saved inspector", () => {
  useWorkflowEditorStore.setState({ scopePath: ["loop"] });
  renderHook(() => useWorkflowEditorPosition(draft, false));
  expect(useWorkflowEditorStore.getState().scopePath).toEqual(["loop"]);
});
