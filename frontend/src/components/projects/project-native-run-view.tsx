"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowUpRight, PanelRightClose, PanelRightOpen } from "lucide-react";
import Link from "next/link";
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type FitViewOptions,
  type Node,
} from "@xyflow/react";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";

import { ApprovalVerdict } from "@/components/workflows/node-editor/approval-verdict";
import { StepApprovalRow } from "@/components/runs/workflow-approvals-card";
import { RunAnswer } from "@/components/workflows/runs/run-answer";
import { RunFiles } from "@/components/workflows/runs/run-files";
import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { WorkflowRunQuestions } from "@/components/workflows/runs/run-questions";
import { NodeRunStatusLabel, WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { ErrorState, LoadingState } from "@/components/states";
import { Button } from "@/components/ui";
import { JsonView } from "@/components/ui/json-view";
import { summarizeNodeRuns } from "@/components/workflows/canvas/run-overlay";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { useDecideWorkflowApproval } from "@/hooks/use-workflow-approvals";
import { usePermissions } from "@/hooks/use-permissions";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { qk } from "@/lib/query-keys";
import { listRunApprovals } from "@/lib/workflows/approvals-api";
import type { NodeInstance, WorkflowGraph, WorkflowNodeRunRead } from "@/lib/workflows/types";
import { cn } from "@/lib/utils";
import { Perm } from "@/types/permissions";

import "@xyflow/react/dist/style.css";

// React Flow defaults to 0.5, which clips a multi-step run in the project's
// center column. The same bounds serve initial fit and the Fit View control.
const RUN_MIN_ZOOM = 0.05;
const RUN_FIT_OPTIONS: FitViewOptions = { padding: 0.12, minZoom: RUN_MIN_ZOOM, maxZoom: 1 };

/**
 * A run snapshot in project context. It deliberately owns its xyflow state:
 * WorkflowCanvas reads the singleton draft editor store, so seeding that store
 * from a project page could replace an editor open elsewhere in the console.
 */
export function ProjectNativeRunView({
  runId,
  detailsOnly = false,
  graphActive = true,
  selectedNodeId,
  onNodeSelect,
}: {
  runId: string;
  detailsOnly?: boolean;
  /** Mount the canvas only when its host is visible, so initial Fit View has real bounds. */
  graphActive?: boolean;
  selectedNodeId?: string | null;
  onNodeSelect?: (nodeId: string) => void;
}) {
  if (!runId) return <NoRun />;
  return (
    <RunContent
      key={runId}
      runId={runId}
      detailsOnly={detailsOnly}
      graphActive={graphActive}
      selectedNodeId={selectedNodeId}
      onNodeSelect={onNodeSelect}
    />
  );
}

function NoRun() {
  const t = useTranslations("projects.workflowRunView");
  return <p className="text-muted-foreground p-4 text-sm">{t("noRun")}</p>;
}

function nodeName(node: NodeInstance): string {
  return node.label?.trim() || node.definition_id;
}

/** A projection of the run's frozen graph, not the workflow's current draft. */
function runGraph(
  graph: WorkflowGraph,
  rows: WorkflowNodeRunRead[],
  selectedId: string | null,
): { nodes: Node[]; edges: Edge[] } {
  const summaries = summarizeNodeRuns(rows);
  return {
    nodes: graph.nodes.map((instance) => {
      const summary = summaries.get(instance.id);
      return {
        id: instance.id,
        position: { x: instance.layout.x, y: instance.layout.y },
        data: {
          label: (
            <span className="flex min-w-0 flex-col gap-1 text-left">
              <span className="font-medium break-words">{nodeName(instance)}</span>
              {summary && <NodeRunStatusLabel status={summary.status} />}
            </span>
          ),
        },
        selected: instance.id === selectedId,
        draggable: false,
        connectable: false,
        style: {
          width: instance.layout.width ?? 180,
          minHeight: instance.layout.height ?? 64,
        },
      };
    }),
    edges: graph.edges.map((edge, index) => ({
      id: edge.id || `edge-${index}`,
      source: edge.source_node_id,
      target: edge.target_node_id,
      type: "smoothstep",
    })),
  };
}

/** Read-only frozen or published graph; no workflow editor store is touched. */
export function ProjectWorkflowGraph({
  graph,
  nodeRuns = [],
  selectedNodeId = null,
  onNodeSelect,
}: {
  graph: WorkflowGraph;
  nodeRuns?: WorkflowNodeRunRead[];
  selectedNodeId?: string | null;
  onNodeSelect?: (nodeId: string) => void;
}) {
  const t = useTranslations("projects.workflowRunView");
  const view = useMemo(
    () => runGraph(graph, nodeRuns, selectedNodeId),
    [graph, nodeRuns, selectedNodeId],
  );
  if (graph.nodes.length === 0)
    return <p className="text-muted-foreground p-4 text-sm">{t("noGraph")}</p>;
  return (
    <ReactFlow
      nodes={view.nodes}
      edges={view.edges}
      minZoom={RUN_MIN_ZOOM}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable
      fitView
      fitViewOptions={RUN_FIT_OPTIONS}
      onNodeClick={(_, node) => onNodeSelect?.(node.id)}
    >
      <Background />
      <Controls showInteractive={false} fitViewOptions={RUN_FIT_OPTIONS} />
    </ReactFlow>
  );
}

function RunContent({
  runId,
  detailsOnly,
  graphActive,
  selectedNodeId,
  onNodeSelect,
}: {
  runId: string;
  detailsOnly: boolean;
  graphActive: boolean;
  selectedNodeId?: string | null;
  onNodeSelect?: (nodeId: string) => void;
}) {
  const t = useTranslations("projects.workflowRunView");
  const errors = useTranslations("errors");
  const noOutput = useTranslations("projects.production.nativeWorkflow");
  const { run, nodes: nodeRuns, files, graph, isLoading, error, refetch } = useWorkflowRun(runId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectNode = (nodeId: string) => {
    if (selectedNodeId === undefined) setSelectedId(nodeId);
    onNodeSelect?.(nodeId);
  };
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const detailsButton = useRef<HTMLButtonElement>(null);
  const detailsRegion = useRef<HTMLElement>(null);
  const nodeSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!detailsOnly && detailsOpen) nodeSelect.current?.focus({ preventScroll: true });
  }, [detailsOnly, detailsOpen]);
  useEffect(() => {
    if (detailsOnly || !detailsOpen) return;
    const closeInspector = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        !detailsRegion.current?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      setDetailsOpen(false);
      detailsButton.current?.focus();
    };
    window.addEventListener("keydown", closeInspector);
    return () => window.removeEventListener("keydown", closeInspector);
  }, [detailsOnly, detailsOpen]);
  const currentNodeId =
    nodeRuns.find((row) => ["needs_attention", "waiting", "running"].includes(row.status))
      ?.node_instance_id ??
    nodeRuns.at(-1)?.node_instance_id ??
    graph?.nodes[0]?.id ??
    null;
  const requestedId = selectedNodeId === undefined ? selectedId : selectedNodeId;
  const inspectedId = detailsOnly ? (requestedId ?? currentNodeId) : requestedId;
  const selectedNode = graph?.nodes.find((node) => node.id === inspectedId) ?? null;
  const selectedRows = nodeRuns.filter((row) => row.node_instance_id === inspectedId);

  if (error)
    return (
      <ErrorState
        description={getErrorMessage(error, errors)}
        cta={{ label: t("retry"), onClick: () => void refetch() }}
      />
    );
  if (isLoading || run === null || graph === null)
    return <LoadingState variant="skeleton-list" rows={3} />;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-project-native-run={runId}>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="min-w-0 space-y-1">
          <WorkflowRunStatusBadge status={run.status} />
          <RunHandoff runId={run.id} status={run.status} projectRun />
        </div>
        <div className="flex items-center gap-1">
          {!detailsOnly && (
            <Button
              ref={detailsButton}
              variant={detailsOpen ? "secondary" : "ghost"}
              size="sm"
              className="h-9 max-sm:min-h-11"
              aria-label={t("details")}
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsOpen((open) => !open)}
            >
              {detailsOpen ? (
                <PanelRightClose className="size-4" aria-hidden />
              ) : (
                <PanelRightOpen className="size-4" aria-hidden />
              )}
              {t("details")}
            </Button>
          )}
          <Button asChild variant="ghost" size="sm" className="h-9 max-sm:min-h-11">
            <Link href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}>
              {t("openRun")}
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
          </Button>
        </div>
      </div>
      <div
        className={cn(
          "min-h-0 min-w-0 flex-1",
          !detailsOnly && "grid",
          !detailsOnly && detailsOpen && "lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)]",
        )}
      >
        {!detailsOnly && graphActive && (
          <section
            aria-label={t("graph")}
            className={cn(
              "min-h-[24rem] min-w-0 overflow-hidden lg:min-h-0",
              detailsOpen && "hidden lg:block",
            )}
          >
            <ProjectWorkflowGraph
              graph={graph}
              nodeRuns={nodeRuns}
              selectedNodeId={inspectedId}
              onNodeSelect={(nodeId) => {
                selectNode(nodeId);
                setDetailsOpen(true);
              }}
            />
          </section>
        )}
        <aside
          ref={detailsRegion}
          id={detailsId}
          role="region"
          aria-label={t("details")}
          hidden={!detailsOnly && !detailsOpen}
          inert={!detailsOnly && !detailsOpen}
          className={cn(
            "min-h-0 min-w-0 space-y-4 overflow-auto p-4",
            !detailsOnly && "lg:border-l",
          )}
        >
          {graph.nodes.length > 0 && (
            <label className="block text-sm">
              <span className="text-muted-foreground">{t("selectNode")}</span>
              <select
                ref={nodeSelect}
                className="bg-background mt-1 block w-full rounded-md border px-2 py-2"
                value={inspectedId ?? ""}
                onChange={(event) => selectNode(event.target.value)}
              >
                {!inspectedId && (
                  <option value="" disabled>
                    {t("selectNode")}
                  </option>
                )}
                {graph.nodes.map((node) => (
                  <option key={node.id} value={node.id}>
                    {nodeName(node)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <WorkflowRunQuestions runId={run.id} />
          <ProjectRunApprovals runId={run.id} />
          {detailsOnly && graph.nodes.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noGraph")}</p>
          ) : selectedNode ? (
            <section className="space-y-3">
              <h3 className="font-semibold">{nodeName(selectedNode)}</h3>
              <div>
                <h4 className="text-sm font-medium">{t("nodeInput")}</h4>
                <p className="text-muted-foreground mt-1 text-sm">{t("inputUnavailable")}</p>
              </div>
              <div className="space-y-3">
                <h4 className="text-sm font-medium">{t("nodeOutput")}</h4>
                {selectedRows.length ? (
                  selectedRows.map((row) => (
                    <div key={row.id} className="space-y-2 rounded-md border p-3">
                      <NodeRunStatusLabel status={row.status} />
                      {row.approval && (
                        <ApprovalVerdict approval={row.approval} output={row.output} />
                      )}
                      {row.output ? (
                        <JsonView value={row.output} />
                      ) : (
                        <p className="text-muted-foreground text-sm">{noOutput("noOutput")}</p>
                      )}
                      {row.error && (
                        <div role="alert" className="text-destructive text-sm">
                          <JsonView value={row.error} />
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">{noOutput("noOutput")}</p>
                )}
              </div>
            </section>
          ) : (
            <p className="text-muted-foreground text-sm">{t("selectNode")}</p>
          )}
          <section className="space-y-2 border-t pt-4">
            <h3 className="text-sm font-semibold">{t("runOutput")}</h3>
            {run.output ? (
              <RunAnswer output={run.output} />
            ) : (
              <p className="text-muted-foreground text-sm">{noOutput("noOutput")}</p>
            )}
          </section>
          {files.length > 0 && <RunFiles runId={run.id} files={files} />}
        </aside>
      </div>
    </div>
  );
}

/** The existing approval request and decision control, narrowed to this run. */
function ProjectRunApprovals({ runId }: { runId: string }) {
  const t = useTranslations("projects.workflowRunView");
  const { can } = usePermissions();
  const enabled = can(Perm.approvalsDecide);
  const approvals = useQuery({
    queryKey: qk.workflows.runApprovals(runId),
    queryFn: () => listRunApprovals(runId),
    enabled,
    refetchInterval: enabled ? 5000 : false,
  });
  const decide = useDecideWorkflowApproval();
  if (!enabled) return null;
  if (approvals.isLoading) return <LoadingState variant="skeleton-list" rows={1} />;
  if (approvals.error)
    return (
      <div role="alert" className="text-sm">
        <Button variant="outline" size="sm" onClick={() => void approvals.refetch()}>
          {t("retry")}
        </Button>
      </div>
    );
  const pending = approvals.data?.items.filter((approval) => approval.status === "pending") ?? [];
  if (!pending.length) return null;
  return (
    <section className="space-y-2" aria-label={t("approvals")}>
      <h3 className="text-sm font-semibold">{t("approvals")}</h3>
      {pending.map((approval) => (
        <StepApprovalRow
          key={approval.id}
          approval={approval}
          deciding={decide.isPending}
          className="rounded-md border px-3 py-3"
          onDecide={(approved, final, choice, note) =>
            decide.mutate({ id: approval.id, approved, final, choice, note })
          }
        />
      ))}
    </section>
  );
}
