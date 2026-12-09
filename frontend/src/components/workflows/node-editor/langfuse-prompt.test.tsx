import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LangfusePrompt } from "./langfuse-prompt";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import type { NodeInstance } from "@/lib/workflows/types";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-langfuse-prompt", () => ({
  useLangfusePrompt: () => ({ mutate, isPending: false, error: null }),
}));
const node = {
  id: "step",
  definition_id: "ai.prompt",
  config: { instructions: "original", model: "keep-model" },
} as NodeInstance;
beforeEach(() => {
  mutate.mockReset();
  useWorkflowEditorStore.setState({
    workflowId: "workflow",
    graph: { entry_node_id: "step", nodes: [node], edges: [], bindings: [], scopes: [] },
  });
});

it("pins a resolved prompt through local autosave while preserving other config", () => {
  render(<LangfusePrompt workflowId="workflow" node={node} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  fireEvent.click(screen.getByRole("button", { name: "Use this version" }));
  const prompt = { id: "p", name: "priority", version: 1, text: "new", sha256: "hash" };
  mutate.mock.calls[0][1].onSuccess(prompt);
  expect(useWorkflowEditorStore.getState().graph?.nodes[0].config).toEqual({
    model: "keep-model",
    instructions: "new",
    langfuse_prompt: prompt,
  });
  expect(useWorkflowEditorStore.getState().isDirty).toBe(true);
});

it("retains instructions edited while the remote prompt loads", () => {
  render(<LangfusePrompt workflowId="workflow" node={node} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  fireEvent.click(screen.getByRole("button", { name: "Use this version" }));
  useWorkflowEditorStore.getState().updateNodeConfig("step", { instructions: "concurrent edit" });
  mutate.mock.calls[0][1].onSuccess({ text: "remote prompt" });
  expect(useWorkflowEditorStore.getState().graph?.nodes[0].config.instructions).toBe(
    "concurrent edit",
  );
});

it("rejects non-text variables before requesting a prompt", () => {
  render(<LangfusePrompt workflowId="workflow" node={node} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  fireEvent.change(screen.getByLabelText("Variables (JSON string values)"), {
    target: { value: '{"count":1}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Use this version" }));
  expect(mutate).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("does not apply a pending prompt to another workflow with the same node id", () => {
  render(<LangfusePrompt workflowId="workflow" node={node} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  fireEvent.click(screen.getByRole("button", { name: "Use this version" }));
  useWorkflowEditorStore.setState({ workflowId: "other" });
  mutate.mock.calls[0][1].onSuccess({ text: "remote prompt" });
  expect(useWorkflowEditorStore.getState().graph?.nodes[0].config.instructions).toBe("original");
});
