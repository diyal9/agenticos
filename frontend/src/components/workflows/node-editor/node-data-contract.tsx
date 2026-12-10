"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type {
  BindingSource,
  NodeDefinition,
  NodeInstance,
  WorkflowGraph,
} from "@/lib/workflows/types";
import { effectiveDefinition } from "@/lib/workflows/ports";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { useNodeDebugSamples, useNodeDebugSession } from "@/hooks/use-node-debug-session";
import { defsOf, objectFields } from "../property-panel/schema-model";
import { schemaTypeToken } from "../validation/schema";
import { DeclaredOutput } from "./data-view";
import { nodeInputFields } from "./node-input-samples";
import { NodeDebugSources } from "./node-debug-sources";
import { NodeObservedOutput } from "./node-observed-output";

export interface NodeContractProps {
  node: NodeInstance;
  graph: WorkflowGraph;
  definition: NodeDefinition;
}

function SourceName({ source, names }: { source: BindingSource; names: Map<string, string> }) {
  const t = useTranslations("workflows.nodeDebug");
  const ref = (part: Extract<BindingSource, { kind: "node_output" }>) =>
    [names.get(part.node_id) ?? part.node_id, part.port, ...part.field_path].join(" → ");
  switch (source.kind) {
    case "literal":
      return t("literal");
    case "file":
      return t("file");
    case "table":
      return t("table");
    case "node_output":
      return ref(source);
    case "template":
      return source.parts
        .map((part) => (typeof part === "string" ? part : "{" + ref(part) + "}"))
        .join("");
  }
}

export function NodeDataContract({
  node,
  graph,
  definition,
  names,
}: NodeContractProps & { names: Map<string, string> }) {
  const t = useTranslations("workflows");
  const workflowId = useWorkflowEditorStore((state) => state.workflowId) ?? "";
  const data = useWorkflowEditorStore((state) => state.stepData);
  const debug = useNodeDebugSession(workflowId, node.id);
  const samples = useNodeDebugSamples(workflowId, debug.session.sourceRunId);
  const refusedSource = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (
      samples.refused &&
      debug.session.sourceRunId &&
      refusedSource.current !== debug.session.sourceRunId
    ) {
      refusedSource.current = debug.session.sourceRunId;
      debug.clear();
    }
  }, [debug, samples.refused]);
  const fields = nodeInputFields(definition, node, graph, samples.data, true);
  const observedRunId = debug.session.result?.runId ?? data[node.id]?.runId;
  const outputFields = definition.output_schema
    ? objectFields(definition.output_schema, defsOf(definition.output_schema))
    : [];
  return (
    <div className="space-y-4">
      <NodeDebugSources samples={samples} onSource={debug.setSourceRunId} disabled={false} />
      <section className="space-y-2" aria-label={t("stepInput")}>
        <h3 className="text-sm font-semibold">{t("stepInput")}</h3>
        {fields.length === 0 && (
          <p className="text-muted-foreground text-xs">{t("nodeDebug.noInputs")}</p>
        )}
        {fields.map((field) => (
          <div
            key={field.name}
            className="bg-muted/15 space-y-2 rounded-md border px-2.5 py-2 text-xs"
          >
            <div className="flex flex-wrap items-baseline gap-x-2">
              <code className="font-semibold">
                {field.config && t("nodeDebug.config") + " · "}
                {field.name}
              </code>
              <span className="text-muted-foreground">
                {field.schema.type === "object" ? "object" : schemaTypeToken(field.schema)} ·{" "}
                {t(field.required ? "nodeDebug.required" : "nodeDebug.optional")}
              </span>
            </div>
            {field.sources.length === 0 ? (
              <p className="text-muted-foreground">{t("nodeDebug.unbound")}</p>
            ) : (
              field.sources.map((source) => (
                <div key={source.path.join("/")} className="space-y-1 border-l-2 pl-2">
                  {source.path.length > 0 && (
                    <code className="font-medium break-all">
                      {[field.name, ...source.path].join(".")}
                    </code>
                  )}
                  <div className="break-words">
                    <SourceName source={source.source} names={names} />
                  </div>
                  {source.sample === undefined ? (
                    <p className="text-muted-foreground">{t("nodeDebug.noSample")}</p>
                  ) : (
                    <div>
                      <span className="text-muted-foreground">{t("nodeDebug.sample")}</span>
                      <pre className="max-h-24 overflow-auto break-all whitespace-pre-wrap">
                        {JSON.stringify(source.sample, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        ))}
      </section>
      <section className="space-y-2 border-t pt-3" aria-label={t("stepOutput")}>
        <h3 className="text-sm font-semibold">{t("stepOutput")}</h3>
        <DeclaredOutput
          definition={effectiveDefinition(node, definition)}
          intro={t("stepOutputDeclared")}
          fallback={
            outputFields.length ? (
              <div className="space-y-1">
                <p className="text-muted-foreground text-xs">{t("stepOutputDeclared")}</p>
                {outputFields.map((field) => (
                  <div key={field.name} className="flex gap-2 text-xs">
                    <code>{field.name}</code>
                    <span className="text-muted-foreground">
                      {field.schema.type === "object" ? "object" : schemaTypeToken(field.schema)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">{t("stepOutputNone")}</p>
            )
          }
        />
        {observedRunId && workflowId ? (
          <>
            <h4 className="text-xs font-medium">{t("nodeDebug.observed")}</h4>
            <NodeObservedOutput
              workflowId={workflowId}
              node={node}
              graph={graph}
              runId={observedRunId}
            />
          </>
        ) : (
          <p className="text-muted-foreground text-xs">{t("stepNoDataYet")}</p>
        )}
      </section>
    </div>
  );
}
