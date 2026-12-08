"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useProjectExecutions } from "@/hooks/use-project-flow";
import { getErrorMessage } from "@/lib/api-error";
import type { ExecutionView, FlowNode, ProjectFlow } from "@/lib/project-flow-api";
import {
  handoffFields,
  inputFields,
  playableForRun,
  signedPlayable,
} from "@/lib/project-flow-items";
import { MilestoneExecutionRun } from "./milestone-execution-run";

const activeWorkbenchStatuses = new Set(["idle", "queued", "running", "waiting", "parked"]);

export function MilestoneExecution({
  node,
  flow,
  canStart,
  blocked,
  playableId = null,
  buildId = null,
  secondaryStart = false,
  signoffHandoff,
  milestoneOwner = null,
  onSignoff,
  signoffPending = false,
  readDiscussionDraft,
  onViewOutput,
  onViewRun,
}: {
  node: FlowNode;
  flow: ProjectFlow;
  canStart: boolean;
  blocked: boolean;
  playableId?: string | null;
  buildId?: string | null;
  secondaryStart?: boolean;
  signoffHandoff?: string;
  milestoneOwner?: "self" | "owner" | null;
  onSignoff?: () => void;
  signoffPending?: boolean;
  readDiscussionDraft?: () => string;
  onViewOutput?: (taskId: string) => void;
  onViewRun?: (runId: string) => void;
}) {
  const t = useTranslations("projects.production");
  const errors = useTranslations("errors");
  const { query, start } = useProjectExecutions(flow.project_id, node.key);
  const [formOpen, setEditing] = useState<boolean | null>(null);
  const [draftObjective, setObjective] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const parsed = inputFields(node, flow.nodes, new Set());
  const pinned = signedPlayable(flow.nodes, playableId);
  const locked = playableId !== null;
  const fields = playableId ? handoffFields(parsed, playableId) : parsed;
  const runs = (query.data?.runs ?? []).filter(
    (run) =>
      (!buildId || run.id === buildId) &&
      (!locked || playableForRun(flow.nodes, run.input_versions)?.id === playableId),
  );
  const [currentRun, ...previousRuns] = runs;
  const missingHandoff = locked && (!pinned || fields.some((field) => !field.versions.length));
  const activeHandoff =
    node.key === "production" && activeWorkbenchStatuses.has(runs[0]?.status ?? "");
  const ready =
    canStart && !blocked && !missingHandoff && !activeHandoff && !buildId && !node.pending_build;
  const editing = ready && (formOpen ?? (locked && runs.length === 0));
  const objective =
    draftObjective ?? (pinned ? t("execution.handoffObjective", { version: pinned.version }) : "");
  const frozen = Object.fromEntries(
    fields.map((field) => [
      field.key,
      locked
        ? (field.versions.at(-1)?.id ?? "")
        : (selected[field.key] ??
          (field.versions.length === 1 ? (field.versions[0]?.id ?? "") : "")),
    ]),
  );
  const renderRun = (run: ExecutionView, index: number) => {
    const pending = node.pending_build;
    const signoff =
      onSignoff &&
      pending?.execution_id === run.id &&
      pending.build_sha256 === run.build_receipt?.build_sha256
        ? { version: pending.version, onSignoff, pending: signoffPending, handoff: signoffHandoff }
        : undefined;
    return (
      <MilestoneExecutionRun
        key={run.id}
        run={run}
        workbench={node.key === "production"}
        current={index === 0}
        playableVersion={
          pinned ? undefined : playableForRun(flow.nodes, run.input_versions)?.version
        }
        milestoneOwner={milestoneOwner}
        signoff={signoff}
        onViewRun={onViewRun ? () => onViewRun(run.id) : undefined}
        onViewOutput={
          node.deliverables.some((item) => item.external_task_id === run.external_id)
            ? onViewOutput
            : undefined
        }
      />
    );
  };

  if (!query.data?.enabled) {
    if (query.isError)
      return (
        <p role="alert" className="text-sm">
          {t("execution.readFailed")}
        </p>
      );
    return (
      <p className="text-muted-foreground text-sm" role="status">
        {t(query.isPending ? "execution.loading" : "execution.notConfigured")}
      </p>
    );
  }

  return (
    <section className="space-y-3" aria-label={t("execution.title")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{t(`execution.${node.key}`)}</h4>
        {ready && !editing && (!locked || runs.length === 0) && (
          <Button
            size="sm"
            variant={secondaryStart ? "outline" : "default"}
            onClick={() => {
              setObjective(
                (current) =>
                  current ||
                  (pinned ? objective : (readDiscussionDraft?.().trim().slice(0, 1000) ?? "")),
              );
              setEditing(true);
            }}
          >
            {t(`execution.start.${node.key}`)}
          </Button>
        )}
      </div>
      {pinned && (
        <p className="text-sm font-medium">
          {t("execution.handoffPlayable", { version: pinned.version })}
        </p>
      )}
      {buildId && !runs.length && (
        <p role="status" className="text-muted-foreground text-sm">
          {t("execution.buildUnavailable")}
        </p>
      )}
      {locked && runs.length === 0 && canStart && (blocked || missingHandoff) && (
        <p role="status" className="text-muted-foreground text-sm">
          {t("execution.handoffUnavailable")}
        </p>
      )}
      {editing && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            start.mutate(
              { objective: objective.trim(), input_versions: frozen },
              {
                onSuccess: () => {
                  setEditing(false);
                  setObjective(null);
                },
              },
            );
          }}
        >
          <p className="text-muted-foreground text-sm">
            {t(
              node.key === "prototype"
                ? "execution.prototypePreview"
                : "execution.productionPreview",
            )}
          </p>
          <label className="block text-sm">
            {t("execution.objective")}
            <textarea
              required
              maxLength={1000}
              className="mt-1 block w-full rounded border p-2"
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
            />
          </label>
          {locked ? (
            <dl className="divide-border divide-y text-xs">
              {fields.map((field) => (
                <div
                  key={field.key}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 py-1.5"
                >
                  <dt className="text-muted-foreground">
                    {field.kind ? t(`items.${field.kind}`) : t("legacyItem")}
                  </dt>
                  <dd className="text-end font-medium break-words">
                    {field.versions.at(-1)?.version}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            fields.map((field) => (
              <label key={field.key} className="block text-sm">
                {t(`stages.${field.stage}`)} ·{" "}
                {field.kind ? t(`items.${field.kind}`) : t("legacyItem")}
                <select
                  required
                  className="bg-background mt-1 block w-full rounded border p-2"
                  value={frozen[field.key]}
                  onChange={(event) =>
                    setSelected({ ...selected, [field.key]: event.target.value })
                  }
                >
                  <option value="">{t("execution.select")}</option>
                  {field.versions.map((v) => (
                    <option value={v.id} key={v.id}>
                      {v.version}
                      {v.summary ? ` · ${v.summary.slice(0, 70)}` : ""}
                    </option>
                  ))}
                </select>
              </label>
            ))
          )}
          {start.error && (
            <p role="alert" className="text-destructive text-sm">
              {getErrorMessage(start.error, errors)}
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              type="submit"
              disabled={
                !ready ||
                start.isPending ||
                !objective.trim() ||
                Object.values(frozen).some((id) => !id)
              }
            >
              {node.key === "prototype"
                ? t("execution.confirmPrototype")
                : t("execution.confirmProduction")}
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={start.isPending}
              onClick={() => setEditing(false)}
            >
              {t("execution.cancel")}
            </Button>
          </div>
        </form>
      )}
      {node.key === "production" && currentRun && previousRuns.length ? (
        <>
          {renderRun(currentRun, 0)}
          <details>
            <summary className="text-muted-foreground cursor-pointer text-sm font-medium">
              {t("execution.history", { count: previousRuns.length })}
            </summary>
            <div className="mt-2 space-y-2">
              {previousRuns.map((run, index) => renderRun(run, index + 1))}
            </div>
          </details>
        </>
      ) : (
        runs.map(renderRun)
      )}
      {query.isError && (
        <p role="alert" className="text-sm">
          {t("execution.readFailed")}
        </p>
      )}
    </section>
  );
}
