import type { NodeDefinition } from "@/lib/workflows/types";
import { defsOf, isRecord, objectFields, unwrapOptional } from "../property-panel/schema-model";

export type DebugProblemKey =
  | "expectedObject"
  | "expectedString"
  | "expectedNumber"
  | "expectedBoolean"
  | "expectedArray"
  | "requiredField"
  | "invalidField";

export function debugInputProblems(
  definition: NodeDefinition,
  input: Record<string, unknown>,
): Record<string, DebugProblemKey> {
  const result: Record<string, DebugProblemKey> = {};
  if (!definition.input_schema) return result;
  for (const field of objectFields(definition.input_schema, defsOf(definition.input_schema))) {
    if (!Object.hasOwn(input, field.name)) {
      if (field.required) result[field.name] = "requiredField";
      continue;
    }
    const value = input[field.name];
    const schema = unwrapOptional(field.schema);
    const members = field.schema.anyOf;
    if (
      value === null &&
      (field.schema.type === "null" ||
        (Array.isArray(members) &&
          members.some((member) => isRecord(member) && member.type === "null")))
    )
      continue;
    const type = schema.type;
    if (type === "object" && !isRecord(value)) result[field.name] = "expectedObject";
    if (type === "string" && typeof value !== "string") result[field.name] = "expectedString";
    if (
      (type === "number" || type === "integer") &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        (type === "integer" && !Number.isInteger(value)))
    )
      result[field.name] = "expectedNumber";
    if (type === "boolean" && typeof value !== "boolean") result[field.name] = "expectedBoolean";
    if (type === "array" && !Array.isArray(value)) result[field.name] = "expectedArray";
  }
  return result;
}

export function normalizedDebugField(path: string): string {
  return path.replace(/^(?:step\.input|input)\.?/, "");
}

/** Localize known validation categories; preserve unfamiliar diagnostics in details. */
export function debugProblemKind(message: string): DebugProblemKey {
  if (/^(?:Input should be a valid dictionary|Enter an object)(?:\b|$)/i.test(message))
    return "expectedObject";
  if (/^Input should be a valid string(?:\b|$)/i.test(message)) return "expectedString";
  if (/^Input should be a valid (?:number|integer)(?:\b|$)/i.test(message)) return "expectedNumber";
  if (/^Input should be a valid boolean(?:\b|$)/i.test(message)) return "expectedBoolean";
  if (/^Input should be a valid (?:list|array)(?:\b|$)/i.test(message)) return "expectedArray";
  if (/^Field required$/i.test(message)) return "requiredField";
  return "invalidField";
}
