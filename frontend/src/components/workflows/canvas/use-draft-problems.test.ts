import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { graph, node } from "../validation/fixtures";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { useDraftProblems } from "./use-draft-problems";

afterEach(() => useWorkflowEditorStore.getState().teardown());

it("validates loaded drafts and hides their editing problems in the published view", () => {
  const { result, rerender } = renderHook(({ published }) => useDraftProblems([], published), {
    initialProps: { published: false },
  });
  expect(result.current).toEqual([]);
  act(() =>
    useWorkflowEditorStore
      .getState()
      .seedGraph(graph({ entry: "unavailable", nodes: [node("unavailable", "retired.action")] })),
  );
  expect(result.current.some((problem) => problem.nodeId === "unavailable")).toBe(true);
  rerender({ published: true });
  expect(result.current).toEqual([]);
});
