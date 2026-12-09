"use client";

import { Maximize2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { NodeTile } from "../node-tile";
import { NodeForm } from "../property-panel/node-form";
import { fieldErrors, nodeNames } from "../property-panel/problems";
import type { ValidationProblem } from "../validation";
import { outputRefs } from "@/lib/workflows/types";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { StepName } from "./step-details";
import { CodeEditor } from "../property-panel/code-editor";
import { NodeDataContract } from "./node-data-contract";
import { NodeDebugPanel } from "./node-debug-panel";

interface QuickStepEditorProps {
  canDebug?: boolean;
  node: NodeInstance;
  graph: WorkflowGraph;
  catalog: NodeDefinition[];
  problems: readonly ValidationProblem[];
  onExpand: () => void;
  onClose: () => void;
}

export function QuickStepEditor({
  canDebug = false,
  node,
  graph,
  catalog,
  problems,
  onExpand,
  onClose,
}: QuickStepEditorProps) {
  const t = useTranslations("workflows");
  const common = useTranslations("common");
  const [tab, setTab] = useState("config");
  const [debugOpened, setDebugOpened] = useState(false);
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
          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value);
              if (value === "debug") setDebugOpened(true);
            }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-2"
          >
            {definition && (
              <TabsList
                data-tour="workflow-node-inspect"
                className="flex w-full shrink-0 gap-0 sm:gap-0 [&>button]:min-w-fit [&>button]:flex-1 [&>button]:px-1.5"
              >
                <TabsTrigger value="config">{t("nodeDebug.config")}</TabsTrigger>
                <TabsTrigger value="io">{t("nodeDebug.contract")}</TabsTrigger>
                <TabsTrigger value="debug" disabled={!workflowId}>
                  {t("nodeDebug.debug")}
                </TabsTrigger>
              </TabsList>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto py-2" data-workflow-fields>
              <TabsContent value="config" className="space-y-4">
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
                      onChange={(value) =>
                        updateNodeConfig(node.id, { ...node.config, code: value })
                      }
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
              </TabsContent>
              {definition && (
                <TabsContent value="io">
                  <NodeDataContract
                    node={node}
                    definition={definition}
                    graph={graph}
                    names={names}
                  />
                </TabsContent>
              )}
              {debugOpened && workflowId && definition && (
                <TabsContent forceMount value="debug" className="data-[state=inactive]:hidden">
                  <NodeDebugPanel
                    canDebug={canDebug}
                    workflowId={workflowId}
                    node={node}
                    graph={graph}
                    definition={definition}
                  />
                </TabsContent>
              )}
            </div>
          </Tabs>
        </>
      )}
    </aside>
  );
}
