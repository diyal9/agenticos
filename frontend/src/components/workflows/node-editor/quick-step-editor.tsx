"use client";

import { ArrowRight, Check, Circle, Maximize2, Minimize2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { cn } from "@/lib/utils";
import styles from "./node-workspace.module.css";
import { NodeTile } from "../node-tile";
import { NodeForm } from "../property-panel/node-form";
import { fieldErrors, nodeNames } from "../property-panel/problems";
import type { ValidationProblem } from "../validation";
import { outputRefs, parseBindingFieldPath } from "@/lib/workflows/types";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { StepName } from "./step-details";
import type { CodeEditorView } from "../property-panel/code-editor-field";
import { CodeEditor } from "../property-panel/code-editor";
import { NodeDataContract } from "./node-data-contract";
import { NodeDebugPanel } from "./node-debug-panel";
import { NodeWorkspaceSettings, WorkspaceConnection } from "./node-workspace-settings";
import { useWorkspaceWidth } from "./use-workspace-width";
import { LangfusePrompt } from "./langfuse-prompt";
import { EmailAccountSetup } from "./email-account-setup";
import { InputPane } from "./step-panes";

interface QuickStepEditorProps {
  canDebug?: boolean;
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  node: NodeInstance;
  graph: WorkflowGraph;
  catalog: NodeDefinition[];
  problems: readonly ValidationProblem[];
  onExpand: () => void;
  onClose: () => void;
}

export function QuickStepEditor({
  canDebug = false,
  activeTab,
  onTabChange,
  node,
  graph,
  catalog,
  problems,
  onExpand,
  onClose,
}: QuickStepEditorProps) {
  const t = useTranslations("workflows");
  const common = useTranslations("common");
  const [localTab, setLocalTab] = useState("config");
  const tab = activeTab ?? localTab;
  const workspaceRef = useRef<HTMLElement>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const target = workspaceRef.current;
    if (!target) return;
    const measure = () => setWide(target.getBoundingClientRect().width >= 860);
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, []);
  const codeView = useRef<CodeEditorView | null>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [debugOpened, setDebugOpened] = useState(tab === "debug");
  const workflowId = useWorkflowEditorStore((state) => state.workflowId);
  const expanded = useWorkflowEditorStore((state) => state.editingNodeId === node.id);
  const sizing = useWorkspaceWidth();
  const dirty = useWorkflowEditorStore((state) => state.isDirty);
  const selectTab = (value: string) => {
    setLocalTab(value);
    onTabChange?.(value);
    if (value === "debug") setDebugOpened(true);
    requestAnimationFrame(() => {
      tabsRef.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.focus();
    });
  };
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
  const argKeys = graph.bindings.flatMap((binding) => {
    const [field, key] = parseBindingFieldPath(binding.target_field);
    return binding.target_node_id === node.id && field === "args" && key ? [key] : [];
  });

  return (
    <aside
      ref={workspaceRef}
      data-quick-editor
      data-expanded={expanded}
      aria-label={t("quickStepEditor")}
      style={{ width: expanded ? "min(76rem, 100%)" : `min(${sizing.width}px, 100%)` }}
      className={cn(
        styles.workspace,
        "bg-card absolute inset-y-0 right-0 z-20 flex min-h-0 flex-col border-l shadow-xl max-md:fixed max-md:inset-2 max-md:z-40 max-md:!w-auto max-md:rounded-xl max-md:border",
      )}
    >
      {!expanded && (
        // WAI-ARIA movable window separators are focusable and respond to arrow keys.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <div
          role="separator"
          // Movable separators are keyboard-focusable per the window splitter pattern.
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-label={t("nodeDebug.workspaceWidth")}
          aria-orientation="vertical"
          aria-valuemin={340}
          aria-valuemax={900}
          aria-valuenow={sizing.width}
          className="focus-visible:bg-primary/30 absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none"
          onPointerDown={sizing.onPointerDown}
          onPointerMove={sizing.onPointerMove}
          onPointerUp={sizing.onPointerUp}
          onPointerCancel={sizing.onPointerUp}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            sizing.resizeBy(event.key === "ArrowLeft" ? 40 : -40);
          }}
        />
      )}
      <header
        data-node-workspace-header
        className="flex shrink-0 items-center gap-2 border-b px-3 py-2"
      >
        <NodeTile
          definitionId={node.definition_id}
          category={definition?.category ?? ""}
          className="size-8 shrink-0 rounded-md"
          iconClassName="size-4"
        />
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground mb-1 text-[11px] font-medium">
            {definition?.name ?? t("nodeDebug.workspace")}
          </p>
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
          size="sm"
          aria-label={t(expanded ? "nodeDebug.collapseEditor" : "expandStepEditor")}
          title={t(expanded ? "nodeDebug.collapseEditor" : "expandStepEditor")}
          aria-expanded={expanded}
          onClick={onExpand}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
          <span className="hidden sm:inline">
            {t(expanded ? "nodeDebug.collapseEditor" : "expandStepEditor")}
          </span>
        </Button>
        <Button
          data-node-close
          variant="ghost"
          size="icon"
          aria-label={common("close")}
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <Tabs
        value={tab}
        onValueChange={selectTab}
        className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-2"
      >
        {definition && (
          <TabsList
            ref={tabsRef}
            data-tour="workflow-node-inspect"
            className="bg-muted/50 flex h-9 w-full shrink-0 gap-0 rounded-md p-1 sm:gap-0 [&>button]:min-w-fit [&>button]:flex-1 [&>button]:px-1.5 [&>button]:text-xs"
          >
            <TabsTrigger value="config">{t("nodeDebug.config")}</TabsTrigger>
            <TabsTrigger value="io">{t("nodeDebug.contract")}</TabsTrigger>
            <TabsTrigger value="debug" disabled={!workflowId}>
              {t("nodeDebug.debug")}
            </TabsTrigger>
            <TabsTrigger value="settings">{t("stepTabSettings")}</TabsTrigger>
          </TabsList>
        )}
        <div
          className={cn(
            "min-h-0 flex-1 overflow-hidden pt-3 pb-2",
            expanded && wide && code !== null && tab === "debug" && styles.scriptSplit,
          )}
          data-workflow-fields
        >
          {expanded && wide && code !== null && tab === "debug" && (
            <section className={styles.splitCode} aria-label={t("nodeDebug.scriptWorkspace")}>
              <h3 className="mb-3 text-sm font-semibold">{t("nodeDebug.config")}</h3>
              <CodeEditor
                id={`split-code-${node.id}`}
                viewState={codeView}
                language="python"
                label={definition?.name ?? name}
                value={code}
                argKeys={argKeys}
                onChange={(value) => updateNodeConfig(node.id, { ...node.config, code: value })}
              />
            </section>
          )}
          <TabsContent
            forceMount
            value="config"
            className="h-full space-y-3 overflow-y-auto data-[state=inactive]:hidden"
          >
            {(sources.size > 0 || consumers.size > 0) && (
              <dl className="bg-muted/20 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md px-2.5 py-2 text-xs [&>dd]:min-w-0 [&>dd]:break-words">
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
            <div
              className={
                expanded ? "grid gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]" : ""
              }
            >
              {expanded && definition && (
                <details className="min-w-0 rounded-lg border p-3">
                  <summary className="cursor-pointer text-xs font-medium">
                    {t("nodeDebug.upstreamPreview")}
                  </summary>
                  <InputPane graph={graph} catalog={catalog} node={node} names={names} />
                </details>
              )}
              <div className="min-w-0 space-y-3">
                {node.definition_id === "mcp.call" && <WorkspaceConnection config={node.config} />}
                {node.definition_id === "email.send" && (
                  <EmailAccountSetup
                    nodeId={node.id}
                    catalog={catalog}
                    error={fieldErrors(problems, node.id).get("smtp_secret_id")}
                  />
                )}
                {code !== null && !expanded ? (
                  <div className="space-y-2">
                    <CodeEditor
                      id={`quick-code-${node.id}`}
                      viewState={codeView}
                      active={tab === "config"}
                      language="python"
                      label={definition?.name ?? name}
                      value={code}
                      compact
                      argKeys={argKeys}
                      onChange={(value) =>
                        updateNodeConfig(node.id, { ...node.config, code: value })
                      }
                    />
                  </div>
                ) : definition ? (
                  <NodeForm
                    codeView={codeView}
                    codeActive={tab === "config"}
                    compact={!expanded}
                    definition={definition}
                    node={node}
                    graph={graph}
                    catalog={index}
                    bindings={graph.bindings}
                    errors={fieldErrors(problems, node.id)}
                    updateNodeConfig={(id, config) =>
                      updateNodeConfig(
                        id,
                        Object.hasOwn(config, "instructions") &&
                          config.instructions !== node.config.instructions
                          ? { ...config, langfuse_prompt: undefined }
                          : config,
                      )
                    }
                    upsertBinding={upsertBinding}
                    removeBinding={removeBinding}
                  />
                ) : (
                  <p className="text-muted-foreground text-sm">{t("panelUnknownDefinition")}</p>
                )}
                {workflowId && node.definition_id === "ai.prompt" && (
                  <LangfusePrompt workflowId={workflowId} node={node} />
                )}
              </div>
            </div>
          </TabsContent>
          {definition && (
            <TabsContent value="io" className="h-full overflow-y-auto">
              <NodeDataContract
                node={node}
                definition={definition}
                graph={graph}
                names={names}
                catalog={catalog}
                canEdit
              />
            </TabsContent>
          )}
          {(debugOpened || tab === "debug") && workflowId && definition && (
            <TabsContent
              forceMount
              value="debug"
              className="flex h-full min-h-0 flex-col overflow-hidden data-[state=inactive]:hidden"
            >
              <NodeDebugPanel
                onEditConfig={() => selectTab("config")}
                canDebug={canDebug}
                workflowId={workflowId}
                node={node}
                graph={graph}
                definition={definition}
              />
            </TabsContent>
          )}
          {definition && (
            <TabsContent value="settings" className="h-full overflow-y-auto">
              <NodeWorkspaceSettings
                node={node}
                graph={graph}
                definition={definition}
                catalog={catalog}
                workflowId={workflowId}
                canDebug={canDebug}
              />
            </TabsContent>
          )}
        </div>
      </Tabs>
      {definition && tab !== "debug" && (
        <footer
          className="bg-card shrink-0 space-y-2 border-t px-3 py-2.5"
          data-node-editor-actions
        >
          <div className="flex items-center justify-between gap-3 text-xs">
            <span role="status" className="text-muted-foreground inline-flex items-center gap-1.5">
              {dirty ? (
                <Circle className="size-3" aria-hidden />
              ) : (
                <Check className="size-3" aria-hidden />
              )}
              {t(dirty ? "nodeDebug.unsavedChanges" : "autosaveSaved")}
            </span>
            {problems.some((problem) => problem.nodeId === node.id) && (
              <span className="text-destructive">
                {t("panelProblemsCount", {
                  count: problems.filter((problem) => problem.nodeId === node.id).length,
                })}
              </span>
            )}
          </div>
          {canDebug && workflowId && (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="sm"
                className="h-9 min-h-9 shrink-0 max-md:h-11 max-md:min-h-11"
                onClick={() => selectTab("debug")}
              >
                {t("nodeDebug.prepareTest")}
                <ArrowRight className="size-3.5" aria-hidden />
              </Button>
              <p className="text-muted-foreground text-xs leading-relaxed">
                {t("nodeDebug.nextHint")}
              </p>
            </div>
          )}
        </footer>
      )}
    </aside>
  );
}
