"use client";

import { useTranslations, useLocale } from "next-intl";
import { useNodeDebugRun } from "@/hooks/use-node-debug-run";
import { useNodeDebugSession } from "@/hooks/use-node-debug-session";
import { nodeDebugConfigSignature } from "@/lib/workflows/debug-session";
import { ApiError } from "@/lib/api-error";
import { Spinner } from "@/components/ui";
import { WorkflowRunStatusBadge } from "../runs/run-status";
import { NodeOutputPreview } from "./node-output-preview";
import { nodeSnapshotChanged } from "./node-debug-result";
import type { NodeInstance, WorkflowGraph } from "@/lib/workflows/types";

export function NodeObservedOutput({
  workflowId,
  node,
  graph,
  runId,
}: {
  workflowId: string;
  node: NodeInstance;
  graph: WorkflowGraph;
  runId: string;
}) {
  const t = useTranslations("workflows.nodeDebug");
  const locale = useLocale();
  const page = useTranslations("pages.workflows");
  const {
    run,
    nodes,
    graph: snapshot,
    error,
  } = useNodeDebugRun(runId, workflowId, node.id, { requireStep: false });
  const { session } = useNodeDebugSession(workflowId, node.id);
  const unavailable =
    (error instanceof ApiError && [401, 403, 404].includes(error.status)) ||
    (run !== null && run.workflow_id !== workflowId);
  if (unavailable)
    return (
      <p role="status" className="text-muted-foreground text-xs">
        {t("historyUnavailable")}
      </p>
    );
  if (run === null)
    return (
      <p className="text-muted-foreground text-xs">{error ? t("sampleReadFailed") : <Spinner />}</p>
    );
  const row = nodes.find(
    (item) => item.node_instance_id === node.id && item.scope_path.length === 0,
  );
  const executed = snapshot?.nodes.find((item) => item.id === node.id);
  const own = session.result?.runId === runId ? session.result : null;
  const changed =
    (executed !== undefined && nodeSnapshotChanged(node, executed)) ||
    (own !== null && nodeDebugConfigSignature(node, graph) !== own.configSignature);
  const at = run.created_at ?? run.started_at;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <WorkflowRunStatusBadge status={run.status} />
        <span className="text-xs">
          {t(run.tested_step ? "singleStepSample" : "wholeRunSample")} ·{" "}
          {page(run.mode === "real" ? "runModeReal" : "runModeTest")}
        </span>
        {changed && (
          <span className="rounded border border-amber-400/50 px-2 py-0.5 text-xs">
            {t("historicalResult")}
          </span>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        {t("runContext", {
          run: run.id.slice(0, 8),
          time: at ? new Date(at).toLocaleString(locale) : "—",
        })}
      </p>
      <p className="text-muted-foreground text-xs">
        {t(changed ? "previousDraft" : "recordedOutputHint")}
      </p>
      {row?.output != null ? (
        <NodeOutputPreview value={row.output} />
      ) : (
        <p className="text-muted-foreground text-xs">
          {t(row?.error ? "failedWithoutOutput" : "noObservedOutput")}
        </p>
      )}
    </div>
  );
}
