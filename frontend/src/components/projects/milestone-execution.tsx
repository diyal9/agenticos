"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useProjectExecutions } from "@/hooks/use-project-flow";
import { getErrorMessage } from "@/lib/api-error";
import type { FlowNode, ProjectFlow } from "@/lib/project-flow-api";
import {
  handoffFields,
  inputFields,
  playableForRun,
  signedPlayable,
} from "@/lib/project-flow-items";

export function MilestoneExecution({
  node,
  flow,
  canStart,
  blocked,
  playableId = null,
  readDiscussionDraft,
  onViewOutput,
}: {
  node: FlowNode;
  flow: ProjectFlow;
  canStart: boolean;
  blocked: boolean;
  playableId?: string | null;
  readDiscussionDraft?: () => string;
  onViewOutput?: (taskId: string) => void;
}) {
  const t = useTranslations("projects.production");
  const errors = useTranslations("errors");
  const format = useFormatter();
  const { query, start } = useProjectExecutions(flow.project_id, node.key);
  const [formOpen, setEditing] = useState<boolean | null>(null);
  const [draftObjective, setObjective] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const parsed = inputFields(node, flow.nodes, new Set());
  const pinned = signedPlayable(flow.nodes, playableId);
  const locked = playableId !== null;
  const fields = playableId ? handoffFields(parsed, playableId) : parsed;
  const runs = (query.data?.runs ?? []).filter(
    (run) => !locked || playableForRun(flow.nodes, run.input_versions)?.id === playableId,
  );
  const ready =
    canStart &&
    !blocked &&
    (!locked || (!!pinned && fields.every((field) => field.versions.length > 0)));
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
  const statusLabel = (status: string) =>
    t.has(`execution.states.${status}`) ? t(`execution.states.${status}`) : status;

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
      {locked && !ready && runs.length === 0 && canStart && (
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
      {runs.map((run, index) => (
        <details
          key={run.id}
          open={index === 0 ? true : undefined}
          className="bg-muted/40 rounded p-2 text-xs"
        >
          <summary className="cursor-pointer font-medium">
            {run.objective} · {statusLabel(run.status)}
          </summary>
          {(() => {
            const playable = playableForRun(flow.nodes, run.input_versions);
            return playable && !pinned ? (
              <p className="mt-2 text-sm font-medium">
                {t("execution.handoffPlayable", { version: playable.version })}
              </p>
            ) : null;
          })()}
          {run.build_receipt && (
            <div className="bg-background mt-2 space-y-1 rounded-md border p-3">
              <h5 className="text-sm font-semibold">{t("execution.buildReceipt")}</h5>
              <p className="text-muted-foreground">{t("execution.verifiedPlayable")}</p>
              <details className="mt-2">
                <summary className="cursor-pointer">{t("execution.receiptDetails")}</summary>
                <p className="mt-1 break-all">
                  {t("execution.prototypeDigest", { hash: run.build_receipt.prototype_sha256 })}
                </p>
                <p className="break-all">
                  {t("execution.buildDigest", { hash: run.build_receipt.build_sha256 })}
                </p>
              </details>
            </div>
          )}
          {run.checked_at && (
            <p className="text-muted-foreground">
              {t("execution.checked", {
                time: format.dateTime(new Date(run.checked_at), { timeStyle: "medium" }),
              })}
            </p>
          )}
          <p className="text-muted-foreground mt-2 break-all">{run.external_id}</p>
          <ol className="mt-2 space-y-1">
            {run.steps.map((step) => (
              <li key={step.id}>
                {t.has(`execution.stages.${step.title}`)
                  ? t(`execution.stages.${step.title}`)
                  : step.title}{" "}
                · {statusLabel(step.status)}
                {step.dependencies.length > 0 && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {t("execution.dependencies", { steps: step.dependencies.join(", ") })}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {onViewOutput &&
            node.deliverables.some((item) => item.external_task_id === run.external_id) && (
              <Button
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={() => onViewOutput(run.external_id)}
              >
                {t("execution.viewOutput")}
              </Button>
            )}
          {run.url && (
            <a
              className="mt-2 inline-block underline"
              href={run.url}
              target="_blank"
              rel="noreferrer"
            >
              {t("execution.open")}
            </a>
          )}
        </details>
      ))}
      {query.isError && (
        <p role="alert" className="text-sm">
          {t("execution.readFailed")}
        </p>
      )}
    </section>
  );
}
