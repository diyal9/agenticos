"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { effectiveDefinition } from "@/lib/workflows/ports";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { useNodeDebugSamples, useNodeDebugSession } from "@/hooks/use-node-debug-session";
import { defsOf, objectFields } from "../property-panel/schema-model";
import { schemaTypeToken } from "../validation/schema";
import { DeclaredOutput } from "./data-view";
import { nodeInputFields } from "./node-input-samples";
import { NodeDebugSources } from "./node-debug-sources";
import { NodeFieldMapping } from "./node-field-mapping";
import { NodeObservedOutput } from "./node-observed-output";

export interface NodeContractProps {
  node: NodeInstance;
  graph: WorkflowGraph;
  definition: NodeDefinition;
}

export function NodeDataContract({
  node,
  graph,
  definition,
  names,
  catalog = [definition],
  canEdit = false,
}: NodeContractProps & {
  names: Map<string, string>;
  catalog?: NodeDefinition[];
  canEdit?: boolean;
}) {
  const t = useTranslations("workflows");
  const workflowId = useWorkflowEditorStore((state) => state.workflowId) ?? "";
  const data = useWorkflowEditorStore((state) => state.stepData);
  const debug = useNodeDebugSession(workflowId, node.id);
  const samples = useNodeDebugSamples(workflowId, debug.session.sourceRunId, node.id);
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
  const observedRunId =
    debug.session.result?.runId ??
    samples.run?.id ??
    (samples.selectedRunId === null ? data[node.id]?.runId : undefined);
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
        <NodeFieldMapping
          node={node}
          graph={graph}
          catalog={catalog}
          fields={fields}
          names={names}
          canEdit={canEdit}
        />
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
            <h4 className="text-xs font-medium">{t("nodeDebug.recordedOutput")}</h4>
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
