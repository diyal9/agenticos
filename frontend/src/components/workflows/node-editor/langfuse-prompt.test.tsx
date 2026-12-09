import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { LangfusePrompt } from "./langfuse-prompt";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import type { NodeInstance } from "@/lib/workflows/types";

import type { PromptSnapshot, resolveWorkflowPrompt } from "@/lib/workflows/langfuse-api";

const mutate = vi.hoisted(() =>
  vi.fn<
    (
      input: Parameters<typeof resolveWorkflowPrompt>[2],
      callbacks: { onSuccess: (prompt: PromptSnapshot) => void },
    ) => void
  >(),
);
function deliverPrompt(text: string) {
  const call = mutate.mock.lastCall;
  if (!call) throw new Error("The prompt request has not been submitted");
  const snapshot: PromptSnapshot = {
    id: "p",
    name: "priority",
    version: call[0].version,
    text,
    sha256: "hash",
  };
  act(() => call[1].onSuccess(snapshot));
  return snapshot;
}
const request = vi.hoisted(() => ({ isPending: false, error: null as Error | null }));
vi.mock("@/hooks/use-langfuse-prompt", () => ({
  useLangfusePrompt: () => ({ mutate, ...request }),
}));
const node: NodeInstance = {
  id: "step",
  definition_id: "ai.prompt",
  definition_version: 1,
  layout: { x: 0, y: 0 },
  config: { instructions: "original", model: "keep-model" },
};
beforeEach(() => {
  mutate.mockReset();
  request.isPending = false;
  request.error = null;
  useWorkflowEditorStore.setState({
    workflowId: "workflow",
    graph: { entry_node_id: "step", nodes: [node], edges: [], bindings: [], scopes: [] },
  });
});

it("pins a resolved prompt through local autosave while preserving other config", () => {
  render(<LangfusePrompt workflowId="workflow" node={node} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  const version = screen.getByRole("spinbutton", { name: "Version" });
  const pin = screen.getByRole("button", { name: "Use this version" });
  fireEvent.change(version, { target: { value: "0" } });
  expect(pin).toBeDisabled();
  fireEvent.change(version, { target: { value: "1.5" } });
  expect(pin).toBeDisabled();
  fireEvent.change(version, { target: { value: "2" } });
  fireEvent.click(pin);
  expect(mutate.mock.lastCall?.[0]).toEqual({ name: "priority", version: 2, variables: {} });
  const prompt = deliverPrompt("new");
  expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config).toEqual({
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
  deliverPrompt("remote prompt");
  expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config.instructions).toBe(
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
  deliverPrompt("remote prompt");
  expect(useWorkflowEditorStore.getState().graph?.nodes[0]?.config.instructions).toBe("original");
});

it("shows the pinned version while a replacement is pending, then surfaces a request failure", () => {
  const pinnedNode: NodeInstance = {
    ...node,
    config: { ...node.config, langfuse_prompt: { name: "priority", version: 2 } },
  };
  request.isPending = true;
  const view = render(<LangfusePrompt workflowId="workflow" node={pinnedNode} />);
  fireEvent.change(screen.getByLabelText("Prompt name"), { target: { value: "priority" } });
  expect(screen.getByText(/priority.*2/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Use this version" })).toBeDisabled();
  request.isPending = false;
  request.error = new Error("Request failed");
  view.rerender(<LangfusePrompt workflowId="workflow" node={pinnedNode} />);
  expect(screen.getByRole("alert")).toBeVisible();
});
