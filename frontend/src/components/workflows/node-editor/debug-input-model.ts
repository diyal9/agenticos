import type { NodeInputField } from "./node-input-samples";
import { isRecord, objectFields, defsOf, unwrapOptional } from "../property-panel/schema-model";
import type { JsonSchema } from "@/lib/workflows/types";

export interface DebugInputControl {
  path: string[];
  schema: JsonSchema;
  sample: unknown;
  required: boolean | undefined;
}

/** Only expand declared properties and authored open-object binding keys. */
export function debugInputControls(fields: NodeInputField[]): DebugInputControl[] {
  return fields.flatMap((field) => {
    const declared = objectFields(field.schema, defsOf(field.schema));
    const keys = [
      ...new Set([
        ...declared.map((entry) => entry.name),
        ...field.sources.flatMap((source) => (source.path.length === 1 ? source.path : [])),
      ]),
    ];
    if (keys.length === 0)
      return [
        {
          path: [field.name],
          schema: field.schema,
          sample: field.sample,
          required: field.required,
        },
      ];
    return keys.map((key) => ({
      path: [field.name, key],
      schema: declared.find((entry) => entry.name === key)?.schema ?? {},
      sample: isRecord(field.sample) ? field.sample[key] : undefined,
      required: declared.find((entry) => entry.name === key)?.required,
    }));
  });
}

export function debugInputValue(input: Record<string, unknown>, path: string[]): unknown {
  if (path.length === 1) return input[path[0]!];
  const parent = input[path[0]!];
  return isRecord(parent) ? parent[path[1]!] : undefined;
}

export function withDebugInputValue(
  input: Record<string, unknown>,
  path: string[],
  value: unknown,
): Record<string, unknown> {
  const [root, child] = path;
  if (root === undefined) return input;
  if (child === undefined) return { ...input, [root]: value };
  const parent = input[root];
  return { ...input, [root]: { ...(isRecord(parent) ? parent : {}), [child]: value } };
}

/** Missing means absent, not false, zero, null or an intentionally empty string. */
export function fillMissingDebugInput(
  input: Record<string, unknown>,
  sample: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...input };
  for (const [key, value] of Object.entries(sample)) {
    if (!Object.hasOwn(input, key)) result[key] = value;
    else if (isRecord(input[key]) && isRecord(value))
      result[key] = fillMissingDebugInput(input[key], value);
  }
  return result;
}

export function parseDebugInput(text: string): Record<string, unknown> | null {
  try {
    const input: unknown = JSON.parse(text);
    return isRecord(input) ? input : null;
  } catch {
    return null;
  }
}

export function debugFieldKind(control: DebugInputControl): "text" | "json" {
  const schema = unwrapOptional(control.schema);
  return schema.type === "string" ||
    (schema.type === undefined && typeof control.sample === "string")
    ? "text"
    : "json";
}
