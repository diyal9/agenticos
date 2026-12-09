"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button, Spinner } from "@/components/ui";
import { useMoney } from "@/components/providers/currency-provider";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { getErrorMessage } from "@/lib/api-error";
import { formatRunDuration } from "@/lib/utils";
import { isRunTerminal } from "@/lib/workflows/types";
import { WorkflowRunStatusBadge } from "../runs/run-status";

export function NodeDebugResult({
  runId,
  nodeId,
  input,
  revision,
  onAgain,
}: {
  runId: string;
  nodeId: string;
  revision: number | null;
  input: Record<string, unknown>;
  onAgain: () => void;
}) {
  const t = useTranslations("workflows");
  const tp = useTranslations("pages.workflows");
  const translateError = useTranslations("errors");
  const common = useTranslations("common");
  const locale = useLocale();
  const money = useMoney();
  const changed = useWorkflowEditorStore(
    (state) => state.isDirty || state.expectedRevision !== revision,
  );
  const { run, nodes, error, refetch, cancel } = useWorkflowRun(runId);
  const row = nodes.find(
    (entry) => entry.node_instance_id === nodeId && entry.scope_path.length === 0,
  );
  // This is a persisted workflow diagnostic; request failures are localized above.
  const stepProblem = row?.error ?? run?.error;
  return (
    <section aria-label={t("stepTestAndOutput")} className="space-y-3">
      {changed && <p className="text-muted-foreground text-xs">{t("nodeDebug.previousDraft")}</p>}
      {error ? (
        <div role="alert" className="text-destructive text-xs">
          <p>{getErrorMessage(error, translateError)}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {common("retry")}
          </Button>
        </div>
      ) : run ? (
        <div className="flex flex-wrap items-center gap-2" role="status">
          <WorkflowRunStatusBadge status={run.status} />
          {!isRunTerminal(run.status) && (
            <Button
              size="sm"
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate()}
            >
              {t("stepTestStop")}
            </Button>
          )}
        </div>
      ) : (
        <Spinner aria-label={common("loading")} />
      )}
      <h3 className="text-sm font-semibold">{t("nodeDebug.handlerInput")}</h3>
      <pre className="bg-muted max-h-44 overflow-auto rounded p-2 text-xs break-all whitespace-pre-wrap">
        {JSON.stringify(input, null, 2)}
      </pre>
      {run && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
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
      )}
      {stepProblem && (
        <p role="alert" className="text-destructive text-xs break-words">
          {stepProblem.code} · {stepProblem.message}
        </p>
      )}
      {row?.output != null && (
        <>
          <h3 className="text-sm font-semibold">{t("stepOutput")}</h3>
          <pre className="bg-muted max-h-72 overflow-auto rounded p-2 text-xs break-all whitespace-pre-wrap">
            {JSON.stringify(row.output, null, 2)}
          </pre>
        </>
      )}
      {run && isRunTerminal(run.status) && (
        <Button size="sm" variant="outline" onClick={onAgain}>
          {t("nodeDebug.again")}
        </Button>
      )}
    </section>
  );
}
