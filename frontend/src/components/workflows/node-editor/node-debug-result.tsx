"use client";

import { useEffect } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button, Spinner } from "@/components/ui";
import { useMoney } from "@/components/providers/currency-provider";
import { useNodeDebugRun } from "@/hooks/use-node-debug-run";
import { directInputFromGraph, nodeDebugConfigSignature } from "@/lib/workflows/debug-session";
import { ApiError, getErrorMessage } from "@/lib/api-error";
import { formatRunDuration } from "@/lib/utils";
import { isRunTerminal } from "@/lib/workflows/types";
import type { NodeDefinition, NodeInstance, WorkflowGraph } from "@/lib/workflows/types";
import { WorkflowRunStatusBadge } from "../runs/run-status";
import { NodeOutputPreview } from "./node-output-preview";
import { fillMissingDebugInput, debugInputValue } from "./debug-input-model";
import { nodeInputFields } from "./node-input-samples";

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) =>
    typeof item === "object" && item !== null && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
}

export function NodeDebugResult({
  runId,
  workflowId,
  node,
  graph,
  definition,
  input,
  revision,
  configSignature,
  mappedSample,
  onAgain,
  onRetry,
  retryDisabled,
  onUnavailable,
  onEditConfig,
}: {
  runId: string;
  workflowId: string;
  node: NodeInstance;
  graph: WorkflowGraph;
  definition: NodeDefinition;
  input: Record<string, unknown>;
  revision: number | null;
  configSignature: string;
  mappedSample?: Record<string, unknown>;
  onRetry: (input: Record<string, unknown>) => void;
  retryDisabled: boolean;
  onAgain: (input?: Record<string, unknown>, focusField?: string) => void;
  onUnavailable: () => void;
  onEditConfig?: () => void;
}) {
  const t = useTranslations("workflows");
  const tp = useTranslations("pages.workflows");
  const translateError = useTranslations("errors");
  const common = useTranslations("common");
  const locale = useLocale();
  const money = useMoney();
  const {
    run,
    nodes,
    graph: snapshot,
    error,
    refetch,
    cancel,
  } = useNodeDebugRun(runId, workflowId, node.id);
  const invalid =
    (error instanceof ApiError && [401, 403, 404].includes(error.status)) ||
    (run !== null && (run.workflow_id !== workflowId || run.tested_step?.node_id !== node.id)) ||
    (snapshot !== null && (snapshot.nodes.length !== 1 || snapshot.entry_node_id !== node.id));
  useEffect(() => {
    if (invalid) onUnavailable();
  }, [invalid, onUnavailable]);
  if (invalid) return <p role="status">{t("nodeDebug.historyUnavailable")}</p>;
  if (run === null)
    return (
      <div className="space-y-3 p-2">
        {error ? (
          <>
            <p role="alert">{getErrorMessage(error, translateError)}</p>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              {common("retry")}
            </Button>
          </>
        ) : (
          <Spinner aria-label={common("loading")} />
        )}
      </div>
    );
  const row = nodes.find(
    (entry) => entry.node_instance_id === node.id && entry.scope_path.length === 0,
  );
  const actualInput = snapshot ? directInputFromGraph(snapshot, node.id, definition) : null;
  const executed = snapshot?.nodes.find((entry) => entry.id === node.id);
  const changed =
    (configSignature.length > 0 && nodeDebugConfigSignature(node, graph) !== configSignature) ||
    (executed !== undefined && nodeSnapshotChanged(node, executed));
  const stepProblem = row?.error ?? run.error;
  const missingKey = stepProblem?.message.match(/\bKeyError:\s*['"]?([\w-]+)/)?.[1];
  const mappedField =
    missingKey && actualInput
      ? nodeInputFields(definition, node, graph, {})
          .flatMap((field) => field.sources.map((source) => [field.name, ...source.path]))
          .find(
            (path) =>
              path.at(-1) === missingKey && debugInputValue(actualInput, path) === undefined,
          )
      : undefined;
  const repair =
    mappedField &&
    actualInput &&
    mappedSample &&
    debugInputValue(mappedSample, mappedField) !== undefined
      ? () => onAgain(fillMissingDebugInput(actualInput, mappedSample), mappedField.join("."))
      : null;
  const started = run.created_at ?? run.started_at;
  const terminal = isRunTerminal(run.status);
  return (
    <section
      aria-label={t("stepTestAndOutput")}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <header className="bg-muted/30 shrink-0 space-y-2 rounded-lg border px-3 py-3">
        <div className="flex flex-wrap items-center gap-2" role="status">
          <WorkflowRunStatusBadge status={run.status} />
          <span className="text-muted-foreground text-xs">
            {tp(run.mode === "real" ? "runModeReal" : "runModeTest")}
          </span>
          {changed && (
            <span className="rounded border border-amber-400/50 bg-amber-50/50 px-2 py-0.5 text-xs dark:bg-amber-950/20">
              {t("nodeDebug.historicalResult")}
            </span>
          )}
        </div>
        <details className="space-y-2">
          <summary className="text-muted-foreground cursor-pointer text-xs leading-relaxed">
            {t("nodeDebug.runContext", {
              run: run.id.slice(0, 8),
              time: started ? new Date(started).toLocaleString(locale) : "—",
            })}
          </summary>
          {revision !== null && (
            <p className="text-muted-foreground text-xs">
              {t("nodeDebug.draftAtStart", { revision })}
            </p>
          )}
          <dl className="text-muted-foreground grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 border-y py-3 text-xs [&>dd]:text-right [&>dd]:font-medium">
            <dt>{tp("runColumns.duration")}</dt>
            <dd>
              {formatRunDuration(
                row?.started_at ?? run.started_at,
                row?.ended_at ?? run.ended_at,
                locale,
              )}
            </dd>
            <dt>{tp("runColumns.cost")}</dt>
            <dd>{money.runCost(run.spent_cost, run.cost_is_partial, locale)}</dd>
          </dl>
        </details>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-1 py-4" data-debug-scroll>
        <p
          className={
            changed
              ? "rounded-md border-l-2 border-amber-400 bg-amber-50/40 px-3 py-2 text-xs leading-relaxed dark:bg-amber-950/20"
              : "text-muted-foreground text-xs leading-relaxed"
          }
        >
          {t(changed ? "nodeDebug.previousDraft" : "nodeDebug.inputOnlyVerified")}
        </p>
        {error && (
          <div role="alert" className="text-destructive text-xs">
            <p>{getErrorMessage(error, translateError)}</p>
            <Button size="sm" variant="outline" onClick={() => void refetch()}>
              {common("retry")}
            </Button>
          </div>
        )}
        {cancel.error && (
          <p role="alert" className="text-destructive text-xs">
            {getErrorMessage(cancel.error, translateError)}
          </p>
        )}
        {stepProblem && (
          <div
            role="alert"
            className="border-destructive/30 bg-destructive/5 space-y-3 rounded-lg border p-3 text-sm"
          >
            <p className="flex items-center gap-2 font-medium">
              <CircleAlert className="text-destructive size-4 shrink-0" aria-hidden />
              {t("nodeDebug.runtimeFailed")}
            </p>
            {/* The authorized run records handler diagnostics, not an HTTP refusal. */}
            <p className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
              {stepProblem.message}
            </p>
            <p className="text-xs">
              {mappedField
                ? t("nodeDebug.missingMappedField", { field: mappedField.join(".") })
                : t("nodeDebug.checkInputAndCode")}
            </p>
            {repair && (
              <Button size="sm" variant="outline" onClick={repair}>
                {t("nodeDebug.repairMissing")}
              </Button>
            )}
            <details className="text-xs">
              <summary className="cursor-pointer">{t("nodeDebug.rawDetails")}</summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap">
                {stepProblem.code} · {stepProblem.message}
              </pre>
            </details>
          </div>
        )}
        {row?.output != null && (
          <>
            <h3 className="text-sm font-semibold">{t("stepOutput")}</h3>
            <NodeOutputPreview value={row.output} />
          </>
        )}
        {actualInput !== null && (
          <details className="text-xs">
            <summary className="cursor-pointer font-medium">{t("nodeDebug.recordedInput")}</summary>
            <pre className="bg-muted mt-2 max-h-56 overflow-auto rounded-lg p-3 break-all whitespace-pre-wrap">
              {JSON.stringify(actualInput, null, 2)}
            </pre>
          </details>
        )}
      </div>
      <footer
        className="bg-card flex shrink-0 flex-wrap items-center gap-2 border-t px-1 py-3"
        data-debug-actions
      >
        {terminal ? (
          <>
            {onEditConfig && (
              <Button size="sm" variant="outline" className="min-h-11" onClick={onEditConfig}>
                <ArrowLeft aria-hidden />
                {t("nodeDebug.editConfig")}
              </Button>
            )}
            <Button
              size="sm"
              className="min-h-11"
              disabled={retryDisabled || actualInput === null}
              onClick={() => actualInput && onRetry(actualInput)}
            >
              <RotateCcw aria-hidden />
              {t("nodeDebug.retrySameInput")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11"
              onClick={() => onAgain(actualInput ?? input)}
            >
              <ArrowRight aria-hidden />
              {t("nodeDebug.editInput")}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
          >
            {t("stepTestStop")}
          </Button>
        )}
        <span className="text-muted-foreground text-xs">{t("nodeDebug.onlySelected")}</span>
      </footer>
    </section>
  );
}

/** Runtime graph comparison intentionally ignores compiled literal input bindings. */
export function nodeSnapshotChanged(current: NodeInstance, executed: NodeInstance): boolean {
  return (
    current.definition_id !== executed.definition_id ||
    current.definition_version !== executed.definition_version ||
    canonical(current.config) !== canonical(executed.config)
  );
}
