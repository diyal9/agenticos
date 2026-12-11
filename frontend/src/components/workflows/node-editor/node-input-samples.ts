import {
  parseBindingFieldPath,
  type BindingSource,
  type NodeDefinition,
  type NodeInstance,
  type NodeOutputRef,
  type WorkflowGraph,
  type JsonSchema,
} from "@/lib/workflows/types";
import { type StepData } from "@/lib/workflows/step-data";
import {
  defsOf,
  isRecord,
  objectFields,
  resolveRef,
  unwrapOptional,
  type Defs,
} from "../property-panel/schema-model";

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

export type MappingSampleKind = "literal" | "pinned" | "history" | "mixed" | "unavailable";
function sampleKind(
  source: BindingSource,
  graph: WorkflowGraph,
  sample: unknown,
): MappingSampleKind {
  if (source.kind === "file" || source.kind === "table" || sample === undefined)
    return "unavailable";
  if (source.kind === "literal") return "literal";
  if (source.kind === "template") return "mixed";
  return source.port !== "error" &&
    graph.nodes.find((node) => node.id === source.node_id)?.pinned_output != null
    ? "pinned"
    : "history";
}

/** Build JSON-Pointer leaves without flattening nested keys or guessing array contracts. */
export function assembleMappedSample(
  sources: readonly { path: string[]; sample: unknown }[],
  schema: JsonSchema,
  definitions: Defs = defsOf(schema),
): { value: unknown; issue: "mappingConflict" | "mappingPathUnsupported" | undefined } {
  const known = sources.filter((source) => source.sample !== undefined);
  for (let index = 0; index < sources.length; index++)
    for (let other = index + 1; other < sources.length; other++) {
      const a = sources[index]!.path,
        b = sources[other]!.path;
      if (
        a.every((part, offset) => part === b[offset]) ||
        b.every((part, offset) => part === a[offset])
      )
        return { value: undefined, issue: "mappingConflict" };
    }
  let failed = false;
  const place = (base: unknown, path: string[], value: unknown, contract: JsonSchema): unknown => {
    if (path.length === 0) return value;
    contract = resolveRef(unwrapOptional(resolveRef(contract, definitions)), definitions);
    const [part, ...tail] = path;
    if (part === undefined || ["__proto__", "constructor", "prototype"].includes(part)) {
      failed = true;
      return undefined;
    }
    if (contract.type === "array") {
      if (!/^(0|[1-9]\d*)$/.test(part) || Number(part) > 1000) {
        failed = true;
        return undefined;
      }
      const result = Array.isArray(base) ? [...base] : [];
      const items = isRecord(contract.items) ? contract.items : {};
      result[Number(part)] = place(result[Number(part)], tail, value, items);
      return result;
    }
    if (/^\d+$/.test(part) && contract.type !== "object") {
      failed = true;
      return undefined;
    }
    const result = isRecord(base) ? { ...base } : {};
    const properties = isRecord(contract.properties) ? contract.properties : {};
    const child = properties[part];
    Object.defineProperty(result, part, {
      value: place(
        Object.hasOwn(result, part) ? result[part] : undefined,
        tail,
        value,
        isRecord(child) ? child : {},
      ),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return result;
  };
  let value: unknown;
  for (const source of known) value = place(value, source.path, source.sample, schema);
  const hasHole = (item: unknown): boolean => {
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index++)
        if (!Object.hasOwn(item, index) || hasHole(item[index])) return true;
    } else if (isRecord(item)) return Object.values(item).some(hasHole);
    return false;
  };
  if (hasHole(value)) failed = true;
  return {
    value: failed ? undefined : value,
    issue: failed ? "mappingPathUnsupported" : undefined,
  };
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
      if (root !== field.name) return [];
      const sample = bindingSample(binding.source, graph, data);
      return [
        {
          path,
          source: binding.source,
          sample,
          sampleKind: sampleKind(binding.source, graph, sample),
        },
      ];
    });
    const assembled = assembleMappedSample(sources, field.schema, defsOf(schema));
    return { ...field, sources, sample: assembled.value, mappingIssue: assembled.issue };
  });
}

export type NodeInputField = ReturnType<typeof nodeInputFields>[number];

export function mappedNodeInput(fields: NodeInputField[]): Record<string, unknown> {
  return Object.fromEntries(
    fields.filter((field) => field.sample !== undefined).map((field) => [field.name, field.sample]),
  );
}
