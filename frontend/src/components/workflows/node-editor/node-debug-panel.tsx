"use client";

import { useTranslations } from "next-intl";
import { isInsideALoop } from "@/lib/workflows/step-data";
import { outputRefs, parseBindingFieldPath } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { isRecord } from "../property-panel/schema-model";
import type { NodeContractProps } from "./node-data-contract";
import { NodeDebugForm } from "./node-debug-form";

const DIRECT_STEPS = new Set(["ai.prompt", "code.python.simple", "core.output"]);

function unavailable({ node, graph, definition }: NodeContractProps) {
  if (node.disabled) return "disabled";
  if (
    isInsideALoop(graph, node.id) ||
    node.scope_id ||
    node.definition_id.startsWith("trigger.") ||
    definition.kind !== "action"
  )
    return "control";
  if (definition.effect_kind === "write") return "write";
  if (!DIRECT_STEPS.has(definition.id)) return "unsupported";
  const config = definition.config_schema?.properties;
  const input = definition.input_schema?.properties;
  if (
    isRecord(config) &&
    graph.bindings.some((binding) => {
      const [field] = parseBindingFieldPath(binding.target_field);
      return (
        binding.target_node_id === node.id &&
        field !== undefined &&
        Object.hasOwn(config, field) &&
        !(isRecord(input) && Object.hasOwn(input, field)) &&
        outputRefs(binding.source).length > 0
      );
    })
  )
    return "boundConfig";
  return null;
}

export function NodeDebugPanel(
  props: NodeContractProps & { workflowId: string; canDebug: boolean; onEditConfig?: () => void },
) {
  const t = useTranslations("workflows.nodeDebug");
  const status = useWorkflowEditorStore((state) => state.directTests[props.node.id]?.status.kind);
  const tracking = status === "pending" || status === "run";
  const reason = !props.canDebug ? "permission" : tracking ? null : unavailable(props);
  return reason ? (
    <p role="note" className="text-muted-foreground rounded-md border p-3 text-sm">
      {t(reason)}
    </p>
  ) : (
    <NodeDebugForm {...props} />
  );
}
