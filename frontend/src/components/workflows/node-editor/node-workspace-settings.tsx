"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { MoreOptions } from "@/components/ui";
import { appToolLabel } from "@/components/workflows/apps";
import { PolicySection } from "@/components/workflows/property-panel/policy-section";
import { useMcpAppStep } from "@/components/workflows/use-app-connections";
import { connectionLabel } from "@/lib/mcp-servers";
import { ROUTES } from "@/lib/constants";
import { canSwitchOff } from "@/lib/workflows/switch-off";
import { isTrigger } from "@/lib/workflows/triggers";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { StepNote, StepSwitch } from "./step-details";
import { MODEL_STEPS, StepEvals } from "./step-evals";
import { OutputPane } from "./step-panes";

export function NodeWorkspaceSettings({
  node,
  graph,
  definition,
  catalog,
  workflowId,
  canDebug,
}: {
  node: NodeInstance;
  graph: WorkflowGraph;
  definition: NodeDefinition;
  catalog: NodeDefinition[];
  workflowId: string | null;
  canDebug: boolean;
}) {
  const t = useTranslations("workflows");
  const store = useWorkflowEditorStore.getState();
  return (
    <div className="space-y-6">
      {canSwitchOff(graph, node, definition) && (
        <StepSwitch node={node} onChange={store.updateNodeDetails} />
      )}
      {node.definition_id !== "loop.item" && !isTrigger(definition) && (
        <PolicySection
          definition={definition}
          node={node}
          updateNodePolicy={store.updateNodePolicy}
        />
      )}
      <StepNote node={node} disabled={false} onChange={store.updateNodeDetails} />
      {workflowId && (
        <MoreOptions label={t("nodeDebug.fixedOutput")}>
          <OutputPane
            workflowId={workflowId}
            catalog={catalog}
            graph={graph}
            node={node}
            definition={definition}
            showTestAction={false}
          />
        </MoreOptions>
      )}
      {node.definition_id === "mcp.call" && <WorkspaceConnection config={node.config} />}
      {workflowId && canDebug && MODEL_STEPS.has(node.definition_id) && (
        <MoreOptions label={t("stepTabEvals")}>
          <StepEvals workflowId={workflowId} graph={graph} node={node} />
        </MoreOptions>
      )}
    </div>
  );
}

/** Connection authority and the raw tool remain visible in the expanded workspace. */
export function WorkspaceConnection({ config }: { config: Record<string, unknown> }) {
  const t = useTranslations("workflows");
  const mcp = useMcpAppStep(config);
  if (mcp === null || mcp.tool === "") return null;
  return (
    <p className="text-muted-foreground text-xs">
      {t("appPanelNote", {
        tool: appToolLabel(mcp.app, mcp.tool, t),
        raw: mcp.tool,
        connection: connectionLabel(mcp.connection),
      })}{" "}
      <Link
        href={`${ROUTES.MCP_SERVERS}?server=${encodeURIComponent(mcp.connection.catalog_key ?? "")}`}
        className="underline underline-offset-2"
      >
        {t("appPanelLink")}
      </Link>
    </p>
  );
}
