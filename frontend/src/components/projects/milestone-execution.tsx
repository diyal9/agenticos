"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useProjectExecutions } from "@/hooks/use-project-flow";
import { getErrorMessage } from "@/lib/api-error";
import type { FlowNode, ProjectFlow } from "@/lib/project-flow-api";
import { inputFields } from "@/lib/project-flow-items";

export function MilestoneExecution({
  node,
  flow,
  canStart,
  blocked,
  readDiscussionDraft,
  onViewOutput,
}: {
  node: FlowNode;
  flow: ProjectFlow;
  canStart: boolean;
  blocked: boolean;
  readDiscussionDraft?: () => string;
  onViewOutput?: (taskId: string) => void;
}) {
  const t = useTranslations("projects.production");
  const errors = useTranslations("errors");
  const format = useFormatter();
  const { query, start } = useProjectExecutions(flow.project_id, node.key);
  const [editing, setEditing] = useState(false);
  const [objective, setObjective] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const fields = inputFields(node, flow.nodes, new Set());
  const frozen = Object.fromEntries(
    fields.map((field) => [
      field.key,
      selected[field.key] ?? (field.versions.length === 1 ? (field.versions[0]?.id ?? "") : ""),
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
    <section className="space-y-3 rounded-lg border p-3" aria-label={t("execution.title")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">{t(`execution.${node.key}`)}</h4>
        {canStart && !blocked && !editing && (
          <Button
            size="sm"
            onClick={() => {
              setObjective(
                (current) => current || (readDiscussionDraft?.().trim().slice(0, 1000) ?? ""),
              );
              setEditing(true);
            }}
          >
            {t(`execution.start.${node.key}`)}
          </Button>
        )}
      </div>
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
                  setObjective("");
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
          {fields.map((field) => (
            <label key={field.key} className="block text-sm">
              {t(`stages.${field.stage}`)} ·{" "}
              {field.kind ? t(`items.${field.kind}`) : t("legacyItem")}
              <select
                required
                className="bg-background mt-1 block w-full rounded border p-2"
                value={frozen[field.key]}
                onChange={(event) => setSelected({ ...selected, [field.key]: event.target.value })}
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
          ))}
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
                blocked ||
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
      {query.data.runs.map((run, index) => (
        <details
          key={run.id}
          open={index === 0 ? true : undefined}
          className="bg-muted/40 rounded p-2 text-xs"
        >
          <summary className="cursor-pointer font-medium">
            {run.objective} · {statusLabel(run.status)}
          </summary>
          <p className="mt-1 break-all">{run.external_id}</p>
          {run.build_receipt && (
            <div className="mt-2 space-y-1 rounded border p-2">
              <p className="font-medium">{t("execution.buildReceipt")}</p>
              <p className="break-all">
                {t("execution.prototypeDigest", { hash: run.build_receipt.prototype_sha256 })}
              </p>
              <p className="break-all">
                {t("execution.buildDigest", { hash: run.build_receipt.build_sha256 })}
              </p>
            </div>
          )}
          {run.checked_at && (
            <p className="text-muted-foreground">
              {t("execution.checked", {
                time: format.dateTime(new Date(run.checked_at), { timeStyle: "medium" }),
              })}
            </p>
          )}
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
