"use client";

import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { NativeDisclosure } from "@/components/ui/native-disclosure";
import { JsonView } from "@/components/ui/json-view";
import { ErrorState, LoadingState } from "@/components/states";
import { RunAnswer } from "@/components/workflows/runs/run-answer";
import { RunFiles } from "@/components/workflows/runs/run-files";
import { NodeRunStatusLabel } from "@/components/workflows/runs/run-status";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { useTaskRunEvents } from "@/hooks/use-task-run-events";
import { getErrorMessage } from "@/lib/api-error";
import { formatDateTime } from "@/lib/utils";
import { isRunTerminal, type WorkflowNodeRunRead } from "@/lib/workflows/types";

export interface TaskExecutionDetailsProps {
  runId: string;
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string | null) => void;
  tab: "properties" | "deliverables" | "trace";
  onOpenDelivery: () => void;
}

/** Authorized frozen run data only; node inputs are not resolved by this API. */
export function TaskExecutionDetails({
  runId,
  selectedNodeId,
  onNodeSelect,
  tab,
  onOpenDelivery,
}: TaskExecutionDetailsProps) {
  const t = useTranslations("projects.taskWorkspace");
  const view = useTranslations("projects.workflowRunView");
  const workflow = useTranslations("pages.workflows");
  const builder = useTranslations("workflows");
  const errors = useTranslations("errors");
  const locale = useLocale();
  const data = useWorkflowRun(runId);
  const events = useTaskRunEvents(runId, Boolean(data.run && !isRunTerminal(data.run.status)));
  if (data.error)
    return (
      <ErrorState
        description={getErrorMessage(data.error, errors)}
        cta={{ label: view("retry"), onClick: () => void data.refetch() }}
      />
    );
  if (data.isLoading) return <LoadingState variant="pending" />;
  if (!data.run) return <p className="text-muted-foreground text-[13px]">{view("noRun")}</p>;
  const eventLabels: Record<string, string> = {
    run_started: t("eventKinds.run_started"),
    run_succeeded: t("eventKinds.run_succeeded"),
    run_failed: t("eventKinds.run_failed"),
    run_cancelled: t("eventKinds.run_cancelled"),
    run_needs_attention: t("eventKinds.run_needs_attention"),
    run_budget_exceeded: t("eventKinds.run_budget_exceeded"),
    node_dispatched: t("eventKinds.node_dispatched"),
    node_completed: t("eventKinds.node_completed"),
    node_failed: t("eventKinds.node_failed"),
    node_cancelled: t("eventKinds.node_cancelled"),
    node_waiting: t("eventKinds.node_waiting"),
    node_uncertain: t("eventKinds.node_uncertain"),
    node_retrying: t("eventKinds.node_retrying"),
    node_resolved: t("eventKinds.node_resolved"),
    node_budget_wait: t("eventKinds.node_budget_wait"),
    node_skipped: t("eventKinds.node_skipped"),
    loop_started: t("eventKinds.loop_started"),
    iteration_started: t("eventKinds.iteration_started"),
    attempt_reclaimed: t("eventKinds.attempt_reclaimed"),
  };
  const selected = data.graph?.nodes.find((node) => node.id === selectedNodeId) ?? null;
  const rows = selected
    ? data.nodes.filter((row) => row.node_instance_id === selected.id)
    : data.nodes;
  const nodeOutputs = rows.flatMap((row) =>
    row.output === null ? [] : [{ id: row.id, output: row.output }],
  );
  const bindings = data.graph
    ? data.graph.bindings.filter((binding) => binding.target_node_id === selected?.id)
    : [];
  const rowIds = new Set(rows.map((row) => row.id));
  const nodeFiles = selected
    ? data.files.filter(
        (file) => file.producing_node_run_id !== null && rowIds.has(file.producing_node_run_id),
      )
    : data.files;
  const allRowIds = new Set(data.nodes.map((row) => row.id));
  const runFiles = selected
    ? data.files.filter(
        (file) => !file.producing_node_run_id || !allRowIds.has(file.producing_node_run_id),
      )
    : [];
  const eventRows = events.events.filter(
    (event) => !selected || (event.node_run_id !== null && rowIds.has(event.node_run_id)),
  );
  const logs = data.logs.filter((log) => !selected || log.node_instance_id === selected.id);
  const date = (value: string | null) => (value ? formatDateTime(value, locale) : "—");
  return (
    <section
      className="min-w-0 space-y-4 text-[13px]"
      aria-label={t(tab === "deliverables" ? "deliverables" : tab)}
    >
      <label className="block space-y-1.5">
        <span className="text-muted-foreground">{t("chooseNode")}</span>
        <select
          className="border-input bg-field touch:min-h-11 h-8 w-full min-w-0 rounded-lg border px-2 text-[13px] max-md:min-h-11"
          aria-label={t("chooseNode")}
          value={selected?.id ?? ""}
          onChange={(event) => {
            if (event.target.value === "") onNodeSelect(null);
            else if (data.graph?.nodes.some((node) => node.id === event.target.value))
              onNodeSelect(event.target.value);
          }}
        >
          <option value="">{t("allNodes")}</option>
          {data.graph?.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.label?.trim() || node.definition_id}
            </option>
          ))}
        </select>
      </label>
      {tab === "properties" &&
        (selected ? (
          <>
            <dl className="space-y-1">
              <dt className="text-muted-foreground">{t("definition")}</dt>
              <dd>
                <code className="break-all">
                  {selected.definition_id}@{selected.definition_version}
                </code>
              </dd>
            </dl>
            <NativeDisclosure>
              <summary className="cursor-pointer font-medium">{t("configuration")}</summary>
              <JsonView value={selected.config} initialDepth={0} className="mt-2" />
            </NativeDisclosure>
            <NativeDisclosure>
              <summary className="cursor-pointer font-medium">{t("bindings")}</summary>
              <JsonView value={bindings} initialDepth={0} className="mt-2" />
            </NativeDisclosure>
            {selected.notes && (
              <div>
                <h3 className="font-medium">{builder("stepNotes")}</h3>
                <p className="break-words whitespace-pre-wrap">{selected.notes}</p>
              </div>
            )}
            {selected.policy && (
              <NativeDisclosure>
                <summary className="cursor-pointer font-medium">{builder("policySection")}</summary>
                <JsonView value={selected.policy} initialDepth={0} />
              </NativeDisclosure>
            )}
            <div>
              <h3 className="font-medium">{view("nodeInput")}</h3>
              <p className="text-muted-foreground mt-1">{view("inputUnavailable")}</p>
            </div>
            {rows.length === 0 ? (
              <p className="text-muted-foreground">{workflow("nodeStatus.notReached")}</p>
            ) : (
              <ol className="space-y-3">
                {rows.map((row) => (
                  <li key={row.id} className="space-y-2 border-t pt-3" data-node-run={row.id}>
                    <ExecutionRow row={row} />
                    <h3 className="font-medium">{view("nodeOutput")}</h3>
                    {row.output === null ? (
                      <p className="text-muted-foreground">{t("noNodeOutput")}</p>
                    ) : (
                      <RunAnswer output={row.output} />
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">{t("chooseNode")}</p>
        ))}
      {tab === "deliverables" && (
        <>
          <Button
            variant="outline"
            size="sm"
            className="touch:min-h-11 h-8 rounded-lg max-md:min-h-11"
            onClick={onOpenDelivery}
          >
            {t("viewDelivery")}
          </Button>
          <div className="space-y-2">
            <h3 className="font-medium">{selected ? view("nodeOutput") : view("runOutput")}</h3>
            {selected ? (
              nodeOutputs.length > 0 ? (
                nodeOutputs.map((entry) => (
                  <div key={entry.id} className="space-y-1">
                    <code className="text-muted-foreground">{entry.id}</code>
                    <RunAnswer output={entry.output} />
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground">{t("noNodeOutput")}</p>
              )
            ) : data.run.output === null ? (
              <p className="text-muted-foreground">{t("noDelivery")}</p>
            ) : (
              <RunAnswer output={data.run.output} />
            )}
          </div>
          <RunFiles runId={runId} files={nodeFiles} />
          {runFiles.length > 0 && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-muted-foreground">{t("runFilesScope")}</p>
              <RunFiles runId={runId} files={runFiles} />
            </div>
          )}
        </>
      )}
      {tab === "trace" && (
        <>
          <p className="text-muted-foreground">{t("traceScopeHint")}</p>
          {rows.length === 0 ? (
            !events.isLoading &&
            !events.error &&
            eventRows.length === 0 &&
            !data.logsError &&
            logs.length === 0 ? (
              <p className="text-muted-foreground">{t("noTrace")}</p>
            ) : null
          ) : (
            <ol className="space-y-3">
              {rows.map((row) => (
                <li key={row.id} className="space-y-2 rounded-lg border p-3" data-node-run={row.id}>
                  <p className="font-medium">
                    {data.graph?.nodes.find((node) => node.id === row.node_instance_id)?.label ||
                      row.node_instance_id}
                  </p>
                  <ExecutionRow row={row} />
                </li>
              ))}
            </ol>
          )}
          {events.error ? (
            <ErrorState
              description={t("traceFailed")}
              cta={{ label: view("retry"), onClick: () => void events.refetch() }}
            />
          ) : events.isLoading ? (
            <LoadingState variant="pending" />
          ) : (
            <ol className="space-y-2">
              {eventRows.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center gap-2 border-t pt-2">
                  <span title={event.kind}>
                    {Object.hasOwn(eventLabels, event.kind) ? eventLabels[event.kind] : event.kind}
                  </span>
                  <time dateTime={event.created_at}>{date(event.created_at)}</time>
                  {event.node_run_id && (
                    <span className="text-muted-foreground" title={event.node_run_id}>
                      {data.graph?.nodes.find(
                        (node) =>
                          node.id ===
                          data.nodes.find((row) => row.id === event.node_run_id)?.node_instance_id,
                      )?.label || event.node_run_id.slice(0, 8)}
                    </span>
                  )}
                  {attemptNumber(event.payload) !== undefined && (
                    <span>
                      {t("attempts")}: {attemptNumber(event.payload)}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          <h3 className="font-medium">{workflow("logsTitle")}</h3>
          {data.logsError ? (
            <ErrorState
              description={getErrorMessage(data.logsError, errors)}
              cta={{ label: view("retry"), onClick: () => void data.refetch() }}
            />
          ) : logs.length === 0 ? (
            <p className="text-muted-foreground">{workflow("logsEmpty")}</p>
          ) : (
            <ol className="space-y-2">
              {logs.map((log) => (
                <li key={log.id} className="space-y-1 border-t pt-2">
                  <p className="flex flex-wrap gap-2">
                    <time dateTime={log.created_at}>{date(log.created_at)}</time>
                    <code>{log.outcome}</code>
                  </p>
                  <p className="break-words whitespace-pre-wrap">{log.message}</p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}

function ExecutionRow({ row }: { row: WorkflowNodeRunRead }) {
  const t = useTranslations("projects.taskWorkspace");
  const common = useTranslations("common");
  const locale = useLocale();
  const date = (value: string | null) => (value ? formatDateTime(value, locale) : "—");
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <code className="text-muted-foreground" title={row.id}>
          {row.id.slice(0, 8)}
        </code>
        <NodeRunStatusLabel status={row.status} />
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div>
          <dt className="text-muted-foreground">{t("attempts")}</dt>
          <dd>
            {row.attempts}
            {row.last_attempt_status && <code className="ms-2">{row.last_attempt_status}</code>}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("started")}</dt>
          <dd>{date(row.started_at)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("ended")}</dt>
          <dd>{date(row.ended_at)}</dd>
        </div>
      </dl>
      <NativeDisclosure>
        <summary className="text-muted-foreground cursor-pointer">{t("scope")}</summary>
        <JsonView value={row.scope_path} initialDepth={0} />
      </NativeDisclosure>
      {row.error && (
        <div role="alert" className="text-destructive">
          <span className="font-medium">{common("error")}</span>
          <code className="ms-2">{row.error.code}</code>
          <p className="break-words whitespace-pre-wrap">{row.error.message}</p>
        </div>
      )}
    </>
  );
}

/** Event payloads stay opaque except for a finite positive integral attempt counter. */
function attemptNumber(payload: unknown): number | undefined {
  if (typeof payload !== "object" || payload === null || !("attempt_no" in payload))
    return undefined;
  const value = payload.attempt_no;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
