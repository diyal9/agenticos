"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  bindingFieldPath,
  type JsonSchema,
  type BindingSource,
  type NodeDefinition,
  type NodeInstance,
  type WorkflowGraph,
} from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { BindingField } from "../property-panel/binding-field";
import {
  defsOf,
  objectFields,
  unwrapOptional,
  resolveRef,
  isRecord,
  type Defs,
} from "../property-panel/schema-model";
import { schemaTypeToken } from "../validation/schema";
import { type MappingSampleKind, type NodeInputField } from "./node-input-samples";

interface MappingRow {
  path: string[];
  schema: JsonSchema;
  sample: unknown;
  origin: MappingSampleKind;
  source: BindingSource | undefined;
  required: boolean | undefined;
}

export function mappingContractAt(
  schema: JsonSchema,
  path: string[],
  definitions: Defs = defsOf(schema),
): { schema: JsonSchema; required: boolean | undefined } {
  let current = schema;
  let required: boolean | undefined;
  for (const part of path) {
    const shape = resolveRef(unwrapOptional(resolveRef(current, definitions)), definitions);
    if (shape.type === "array") {
      if (!/^(0|[1-9]\d*)$/.test(part) || !isRecord(shape.items))
        return { schema: {}, required: undefined };
      current = shape.items;
      required = undefined;
    } else {
      const field = objectFields(shape, definitions).find((item) => item.name === part);
      if (!field) return { schema: {}, required: undefined };
      current = field.schema;
      required = field.required;
    }
  }
  return { schema: resolveRef(current, definitions), required };
}

export function mappingValueState(schema: JsonSchema, value: unknown) {
  if (value === undefined) return "mappingMissing";
  if (value === null) return "mappingNull";
  const type = unwrapOptional(schema).type;
  if (typeof type !== "string") return "mappingUnknown";
  const matches =
    type === "array"
      ? Array.isArray(value)
      : type === "object"
        ? typeof value === "object" && !Array.isArray(value)
        : type === "integer"
          ? typeof value === "number" && Number.isInteger(value)
          : type === "number"
            ? typeof value === "number"
            : type === typeof value;
  return matches ? "mappingSampled" : "mappingMismatch";
}

export function NodeFieldMapping({
  node,
  graph,
  catalog,
  fields,
  names,
  canEdit = false,
}: {
  node: NodeInstance;
  graph: WorkflowGraph;
  catalog: NodeDefinition[];
  fields: NodeInputField[];
  names: Map<string, string>;
  canEdit?: boolean;
}) {
  const t = useTranslations("workflows.nodeDebug");
  const store = useWorkflowEditorStore.getState();
  const [retained, setRetained] = useState<Record<string, string[][]>>({});
  return (
    <section className="space-y-2" aria-label={t("fieldMapping")}>
      <h3 className="text-sm font-semibold">{t("fieldMapping")}</h3>
      {fields.flatMap((field) => {
        const definition = catalog.find(
          (item) => item.id === node.definition_id && item.version === node.definition_version,
        );
        const definitions = {
          ...defsOf((field.config ? definition?.config_schema : definition?.input_schema) ?? {}),
          ...defsOf(field.schema),
        };
        const declared = objectFields(field.schema, definitions);
        const rootBound = field.sources.some((source) => source.path.length === 0);
        const missingPaths = rootBound
          ? []
          : [...declared.map((child) => [child.name]), ...(retained[field.name] ?? [])].filter(
              (path, index, all) =>
                !field.sources.some(
                  (source) =>
                    source.path.length > 0 &&
                    path.every((part, offset) => part === source.path[offset]),
                ) &&
                all.findIndex((other) => bindingFieldPath(other) === bindingFieldPath(path)) ===
                  index,
            );
        const rows: MappingRow[] = [
          ...field.sources.map((source) => ({
            path: source.path,
            schema: mappingContractAt(field.schema, source.path, definitions).schema,
            sample: source.sample,
            origin: source.sampleKind,
            source: source.source,
            required: source.path.length
              ? mappingContractAt(field.schema, source.path, definitions).required
              : field.required,
          })),
          ...missingPaths.map((path) => ({
            path,
            schema: mappingContractAt(field.schema, path, definitions).schema,
            sample: undefined,
            origin: "unavailable" as const,
            source: undefined,
            required: mappingContractAt(field.schema, path, definitions).required,
          })),
        ];
        if (rows.length === 0)
          rows.push({
            path: [],
            schema: mappingContractAt(field.schema, [], definitions).schema,
            sample: field.sample,
            origin: "unavailable",
            source: undefined,
            required: field.required,
          });
        return rows.map((row) => {
          const path = [field.name, ...row.path];
          const target = bindingFieldPath(path);
          const type =
            typeof unwrapOptional(row.schema).type === "string"
              ? schemaTypeToken(row.schema)
              : t("mappingUnknownType");
          const source = row.source;
          const label =
            source?.kind === "node_output"
              ? [
                  names.get(source.node_id) ?? source.node_id,
                  source.port,
                  ...source.field_path,
                ].join(" → ")
              : t(
                  source?.kind === "literal"
                    ? "literal"
                    : source?.kind === "template"
                      ? "mappingTemplate"
                      : source?.kind === "file"
                        ? "file"
                        : source?.kind === "table"
                          ? "table"
                          : "unbound",
                );
          return (
            <div
              key={target}
              data-mapping-field={target}
              className="space-y-2 rounded-md border px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <code className="font-semibold break-all">{path.join(".")}</code>
                <span className="text-muted-foreground">
                  {type} ·{" "}
                  {t(
                    row.required === undefined
                      ? "bindingRequirementUnknown"
                      : row.required
                        ? "required"
                        : "optional",
                  )}
                </span>
              </div>
              <p className="break-words">{label}</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <span>{t(field.mappingIssue ?? mappingValueState(row.schema, row.sample))}</span>
                <span className="text-muted-foreground">{t(`mappingOrigin.${row.origin}`)}</span>
              </div>
              {row.sample !== undefined && (
                <details>
                  <summary className="cursor-pointer">{t("sample")}</summary>
                  <pre className="mt-2 max-h-32 overflow-auto break-all whitespace-pre-wrap">
                    {JSON.stringify(row.sample, null, 2)}
                  </pre>
                </details>
              )}
              {canEdit && (
                <details>
                  <summary className="cursor-pointer font-medium">{t("editMapping")}</summary>
                  <div className="pt-3">
                    <BindingField
                      targetNodeId={node.id}
                      targetField={target}
                      name={path.join(".")}
                      schema={row.schema}
                      required={row.required === true}
                      graph={graph}
                      bindings={graph.bindings}
                      catalog={{ items: catalog, total: catalog.length }}
                      onUpsert={store.upsertBinding}
                      onRemove={(id, targetField) => {
                        setRetained((previous) => ({
                          ...previous,
                          [field.name]: [...(previous[field.name] ?? []), row.path],
                        }));
                        store.removeBinding(id, targetField);
                      }}
                    />
                  </div>
                </details>
              )}
            </div>
          );
        });
      })}
    </section>
  );
}
