import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { graph, makeDefinition, node } from "../validation/fixtures";
import { NodeFieldMapping } from "./node-field-mapping";
import { nodeInputFields } from "./node-input-samples";

const step = node("python", "code.python.simple", { code: "args['count']" });
const definition = makeDefinition({
  id: step.definition_id,
  input_schema: {
    type: "object",
    properties: {
      args: {
        type: "object",
        properties: { count: { type: "integer" }, note: { type: "string" } },
      },
    },
  },
});
const original = graph({
  entry: step.id,
  nodes: [step],
  bindings: [
    { target_node_id: step.id, target_field: "args/count", source: { kind: "literal", value: 2 } },
    {
      target_node_id: step.id,
      target_field: "args/note",
      source: { kind: "literal", value: "keep sibling" },
    },
  ],
});

function Mapping({ canEdit = true }: { canEdit?: boolean }) {
  const current = useWorkflowEditorStore((state) => state.graph);
  if (!current) throw new Error("The mapping test requires a seeded graph");
  return (
    <NodeFieldMapping
      node={step}
      graph={current}
      catalog={[definition]}
      fields={nodeInputFields(definition, step, current, {})}
      names={new Map([[step.id, "Python"]])}
      canEdit={canEdit}
    />
  );
}

beforeEach(() => useWorkflowEditorStore.getState().seedGraph(original));
afterEach(() => {
  cleanup();
  useWorkflowEditorStore.getState().teardown();
});

describe("individual input mapping through the real binding control", () => {
  it("allows clearing and retyping one leaf without removing its editor or changing siblings", async () => {
    const user = userEvent.setup();
    render(<Mapping />);
    await user.click(screen.getAllByText("Edit this mapping")[0]!);
    const count = screen.getByLabelText("Args.count");
    expect(count).toHaveValue(2);
    await user.clear(count);
    expect(count).toBeInTheDocument();
    await user.type(count, "7");
    const state = useWorkflowEditorStore.getState();
    expect(state.graph?.bindings).toHaveLength(2);
    expect(state.graph?.bindings).toEqual(
      expect.arrayContaining([
        original.bindings[1],
        {
          target_node_id: step.id,
          target_field: "args/count",
          source: { kind: "literal", value: 7 },
        },
      ]),
    );
    expect(state.graph?.nodes).toEqual(original.nodes);
    expect(state.isDirty).toBe(true);
  });

  it("shows the contract without edit controls when editing is not allowed", () => {
    render(<Mapping canEdit={false} />);
    expect(screen.getByText("args.count")).toBeVisible();
    expect(screen.getByText("args.note")).toBeVisible();
    expect(screen.queryByText("Edit this mapping")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(useWorkflowEditorStore.getState().graph).toEqual(original);
  });

  it("resolves a declared root reference before showing a directly bound object", () => {
    const referenced = makeDefinition({
      id: step.definition_id,
      input_schema: {
        type: "object",
        $defs: { Args: { type: "object", properties: { count: { type: "integer" } } } },
        properties: { args: { $ref: "#/$defs/Args" } },
      },
    });
    const root = graph({
      entry: step.id,
      nodes: [step],
      bindings: [
        {
          target_node_id: step.id,
          target_field: "args",
          source: { kind: "literal", value: { count: 2 } },
        },
      ],
    });
    render(
      <NodeFieldMapping
        node={step}
        graph={root}
        catalog={[referenced]}
        fields={nodeInputFields(referenced, step, root, {})}
        names={new Map()}
      />,
    );
    expect(screen.getByText("args", { exact: true }).parentElement).toHaveTextContent("object");
    expect(screen.queryByText("Type not declared")).toBeNull();
  });
});
