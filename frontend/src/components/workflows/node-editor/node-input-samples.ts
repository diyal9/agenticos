import {
  parseBindingFieldPath,
  type BindingSource,
  type NodeDefinition,
  type NodeInstance,
  type NodeOutputRef,
  type WorkflowGraph,
} from "@/lib/workflows/types";
import { type StepData } from "@/lib/workflows/step-data";
import { defsOf, isRecord, objectFields } from "../property-panel/schema-model";

function referenceSample(
  ref: NodeOutputRef,
  graph: WorkflowGraph,
  data: Record<string, StepData>,
): unknown {
  const stored = data[ref.node_id];
  const node = graph.nodes.find((candidate) => candidate.id === ref.node_id);
  let value: unknown =
    ref.port === "error"
      ? (stored?.error ?? undefined)
      : (node?.pinned_output ?? stored?.output ?? undefined);
  for (const part of ref.field_path) {
    if (!isRecord(value) || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

/** A preview of the binding, never a recorded handler input. Unknown and JSON null are distinct. */
function bindingSample(
  source: BindingSource,
  graph: WorkflowGraph,
  data: Record<string, StepData>,
): unknown {
  switch (source.kind) {
    case "node_output":
      return referenceSample(source, graph, data);
    case "literal":
      return source.value;
    case "file":
    case "table":
      return undefined;
    case "template": {
      let result = "";
      for (const part of source.parts) {
        if (typeof part === "string") {
          result += part;
          continue;
        }
        const sample = referenceSample(part, graph, data);
        if (sample === undefined || sample === null) return undefined;
        result += typeof sample === "string" ? sample : JSON.stringify(sample);
      }
      return result;
    }
  }
}

export function nodeInputFields(
  definition: NodeDefinition,
  node: NodeInstance,
  graph: WorkflowGraph,
  data: Record<string, StepData>,
  includeBoundConfig = false,
) {
  const schema = definition.input_schema ?? {};
  const input = objectFields(schema, defsOf(schema));
  const bindings = graph.bindings.filter((binding) => binding.target_node_id === node.id);
  const configSchema = definition.config_schema ?? {};
  const config = includeBoundConfig
    ? objectFields(configSchema, defsOf(configSchema)).filter(
        (field) =>
          !input.some((entry) => entry.name === field.name) &&
          bindings.some((binding) => parseBindingFieldPath(binding.target_field)[0] === field.name),
      )
    : [];
  const fields = [
    ...input.map((field) => ({ ...field, config: false })),
    ...config.map((field) => ({ ...field, config: true })),
  ];
  return fields.map((field) => {
    const sources = bindings.flatMap((binding) => {
      const [root, ...path] = parseBindingFieldPath(binding.target_field);
      return root === field.name
        ? [{ path, source: binding.source, sample: bindingSample(binding.source, graph, data) }]
        : [];
    });
    const direct = sources.find((item) => item.path.length === 0);
    const mappedKeys = sources.filter((item) => item.path.length && item.sample !== undefined);
    const mapped =
      mappedKeys.length > 0
        ? Object.fromEntries(mappedKeys.map((item) => [item.path.join("/"), item.sample]))
        : undefined;
    const sample = direct ? direct.sample : mapped;
    return { ...field, sources, sample };
  });
}

export type NodeInputField = ReturnType<typeof nodeInputFields>[number];

export function mappedNodeInput(fields: NodeInputField[]): Record<string, unknown> {
  return Object.fromEntries(
    fields.filter((field) => field.sample !== undefined).map((field) => [field.name, field.sample]),
  );
}
