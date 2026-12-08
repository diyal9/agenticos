"use client";

import { Maximize2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui";
import { NodeTile } from "../node-tile";
import { NodeForm } from "../property-panel/node-form";
import { fieldErrors, nodeNames } from "../property-panel/problems";
import type { ValidationProblem } from "../validation";
import { outputRefs } from "@/lib/workflows/types";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { StepName } from "./step-details";
import { CodeEditor } from "../property-panel/code-editor";
import { OutputPane } from "./step-panes";

interface QuickStepEditorProps {
  node: NodeInstance;
  graph: WorkflowGraph;
  catalog: NodeDefinition[];
  problems: readonly ValidationProblem[];
  onExpand: () => void;
  onClose: () => void;
}

export function QuickStepEditor({
  node,
  graph,
  catalog,
  problems,
  onExpand,
  onClose,
}: QuickStepEditorProps) {
  const t = useTranslations("workflows");
  const common = useTranslations("common");
  const [showOutput, setShowOutput] = useState(false);
  const workflowId = useWorkflowEditorStore((state) => state.workflowId);
  const expanded = useWorkflowEditorStore((state) => state.editingNodeId !== null);
  const { updateNodeConfig, upsertBinding, removeBinding } = useWorkflowEditorStore.getState();
  const index = { items: catalog, total: catalog.length };
  const names = nodeNames(graph, index);
  const name = names.get(node.id) ?? node.definition_id;
  const definition = catalog.find(
    (item) => item.id === node.definition_id && item.version === node.definition_version,
  );
  const sources = new Set<string>();
  const consumers = new Set<string>();
  for (const binding of graph.bindings) {
    for (const ref of outputRefs(binding.source)) {
      if (binding.target_node_id === node.id) sources.add(ref.node_id);
      if (ref.node_id === node.id) consumers.add(binding.target_node_id);
    }
  }
  const code =
    node.definition_id === "code.python.simple" && typeof node.config.code === "string"
      ? node.config.code
      : null;

  return (
    <aside
      data-quick-editor
      aria-label={t("quickStepEditor")}
      className="bg-card absolute inset-y-0 right-0 z-20 flex w-full flex-col border-l sm:w-[min(23rem,43%)]"
    >
      {!expanded && (
        <>
          <header className="flex items-center gap-2 border-b p-3">
            <NodeTile
              definitionId={node.definition_id}
              category={definition?.category ?? ""}
              className="size-9 shrink-0 rounded-lg"
              iconClassName="size-4"
            />
            <div className="min-w-0 flex-1">
              <p className="text-muted-foreground text-xs">{t("quickStepEditor")}</p>
              <h2 className="text-sm font-semibold wrap-anywhere">
                <StepName
                  key={node.id}
                  node={node}
                  name={name}
                  catalogName={definition?.name ?? name}
                  disabled={!definition}
                  onChange={useWorkflowEditorStore.getState().updateNodeDetails}
                />
              </h2>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("expandStepEditor")}
              title={t("expandStepEditor")}
              onClick={onExpand}
            >
              <Maximize2 />
            </Button>
            <Button variant="ghost" size="icon" aria-label={common("close")} onClick={onClose}>
              <X />
            </Button>
          </header>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" data-workflow-fields>
            {(sources.size > 0 || consumers.size > 0) && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                {sources.size > 0 && (
                  <>
                    <dt className="text-muted-foreground">{t("quickInputSources")}</dt>
                    <dd>{Array.from(sources, (id) => names.get(id)).join(", ")}</dd>
                  </>
                )}
                {consumers.size > 0 && (
                  <>
                    <dt className="text-muted-foreground">{t("quickOutputConsumers")}</dt>
                    <dd>{Array.from(consumers, (id) => names.get(id)).join(", ")}</dd>
                  </>
                )}
              </dl>
            )}
            {code !== null ? (
              <div className="space-y-2">
                <CodeEditor
                  id={`quick-code-${node.id}`}
                  language="python"
                  label={definition?.name ?? name}
                  value={code}
                  compact
                  argKeys={[]}
                  onChange={(value) => updateNodeConfig(node.id, { ...node.config, code: value })}
                />
              </div>
            ) : definition ? (
              <NodeForm
                compact
                definition={definition}
                node={node}
                graph={graph}
                catalog={index}
                bindings={graph.bindings}
                errors={fieldErrors(problems, node.id)}
                updateNodeConfig={updateNodeConfig}
                upsertBinding={upsertBinding}
                removeBinding={removeBinding}
              />
            ) : (
              <p className="text-muted-foreground text-sm">{t("panelUnknownDefinition")}</p>
            )}
            {definition && workflowId && (
              <div className="border-t pt-3">
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={showOutput}
                  onClick={() => setShowOutput(!showOutput)}
                >
                  {t("stepTestAndOutput")}
                </Button>
                {showOutput && (
                  <div className="mt-3">
                    <OutputPane
                      workflowId={workflowId}
                      catalog={catalog}
                      graph={graph}
                      node={node}
                      definition={definition}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
