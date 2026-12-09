"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useProjectResources } from "@/hooks/use-project-resources";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { ProjectWorkflowRun } from "@/lib/project-workflow-api";
import { currentProjectStage } from "@/lib/project-workflow-navigation";
import { isRunTerminal } from "@/lib/workflows/types";
import type { Project } from "@/types/projects";
import { MilestoneNativeResults, MilestoneNativeRun } from "./milestone-native-workflow";

function activeRun(runs: ProjectWorkflowRun[], selectedId: string | null) {
  const byDepthThenTime = (left: ProjectWorkflowRun, right: ProjectWorkflowRun) =>
    right.depth - left.depth || right.created_at.localeCompare(left.created_at);
  return (
    runs.find((run) => run.id === selectedId) ??
    currentProjectStage(runs) ??
    [...runs].sort(byDepthThenTime)[0] ??
    null
  );
}

/** The project's native flow: one root and its real child runs, approvals and files. */
export function ProjectWorkflowWorkspace({
  project,
  linkedRunId,
}: {
  project: Project;
  linkedRunId?: string | null;
}) {
  const t = useTranslations("projects.workflow");
  const runLabels = useTranslations("pages.runs");
  const workspace = useTranslations("projects.workspaceV2");
  const errors = useTranslations("errors");
  const locale = useLocale();
  const binding = useProjectWorkflow(project.id);
  const resources = useProjectResources(project.id);
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState("");
  const [rootId, setRootId] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  if (binding.isLoading || resources.isLoading)
    return <LoadingState variant="skeleton-list" rows={3} />;
  if (binding.error || resources.error)
    return <ErrorState description={getErrorMessage(binding.error ?? resources.error, errors)} />;
  const workflow = binding.data;
  if (!workflow)
    return (
      <div className="p-6">
        <p>{t("unbound")}</p>
        <Button asChild variant="outline" className="mt-3">
          <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=resources`}>
            {t("openResources")}
          </Link>
        </Button>
      </div>
    );

  const roots = workflow.runs.filter((run) => run.id === run.root_run_id);
  const linkedRoot = workflow.runs.find((run) => run.id === linkedRunId)?.root_run_id;
  const root =
    roots.find((run) => run.id === (rootId ?? linkedRoot)) ??
    roots.find((run) => !isRunTerminal(run.status)) ??
    roots[0] ??
    null;
  const chain = workflow.runs.filter((run) => run.root_run_id === root?.id);
  const selected = activeRun(chain, runId ?? (rootId === null ? (linkedRunId ?? null) : null));
  const priorRoots: ProjectWorkflowRun[] = [];
  const seen = new Set<string>();
  let priorId = root?.retry_of_run_id;
  while (priorId && !seen.has(priorId)) {
    seen.add(priorId);
    const prior = roots.find((run) => run.id === priorId);
    if (!prior) break;
    priorRoots.push(prior);
    priorId = prior.retry_of_run_id;
  }
  const earlierCompletedStage = (workflowId: string) =>
    priorRoots
      .flatMap((prior) => workflow.runs.filter((run) => run.root_run_id === prior.id))
      .find((run) => run.workflow_id === workflowId && run.status === "succeeded");
  const linked = (resources.data?.items ?? [])
    .filter((item) => item.kind === "workflow" && item.resource_id !== workflow.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const label = (run: ProjectWorkflowRun) =>
    run.workflow_id === workflow.id
      ? workflow.name
      : (linked.find((item) => item.resource_id === run.workflow_id)?.name ??
        t("runShort", { id: run.id.slice(0, 8) }));

  return (
    <div className="bg-card grid min-h-0 flex-1 grid-cols-1 overflow-auto rounded-xl border lg:grid-cols-[14rem_minmax(0,1fr)_minmax(18rem,24rem)]">
      <aside
        className="min-w-0 space-y-4 border-b p-4 lg:border-r lg:border-b-0"
        aria-label={t("stages")}
      >
        <h2 className="font-semibold">{t("stages")}</h2>
        <button
          type="button"
          className="hover:bg-muted w-full rounded p-2 text-left text-sm"
          aria-current={selected?.workflow_id === workflow.id ? "step" : undefined}
          disabled={!root}
          onClick={() => root && setRunId(root.id)}
        >
          <span className="block font-medium">{workflow.name}</span>
          {root && <WorkflowRunStatusBadge status={root.status} />}
        </button>
        <ol className="space-y-1">
          {linked.map((item) => {
            const latest = chain.find((run) => run.workflow_id === item.resource_id);
            const previous = latest ? null : earlierCompletedStage(item.resource_id);
            return (
              <li key={item.resource_id}>
                {latest ? (
                  <button
                    type="button"
                    className="hover:bg-muted w-full rounded p-2 text-left text-sm"
                    aria-current={selected?.id === latest.id ? "step" : undefined}
                    onClick={() => setRunId(latest.id)}
                  >
                    <span className="block font-medium">{item.name}</span>
                    <WorkflowRunStatusBadge status={latest.status} />
                  </button>
                ) : previous ? (
                  <Link
                    className="hover:bg-muted block w-full rounded p-2 text-left text-sm"
                    href={ROUTES.WORKFLOW_RUN_DETAIL(previous.workflow_id, previous.id)}
                  >
                    <span className="block font-medium">{item.name}</span>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant="outline">{runLabels("previousRun")}</Badge>
                      <WorkflowRunStatusBadge status={previous.status} />
                    </div>
                  </Link>
                ) : (
                  <span className="text-muted-foreground block w-full p-2 text-sm">
                    <span className="block font-medium">{item.name}</span>
                    {t("notStarted")}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </aside>
      <section className="min-w-0 space-y-5 border-b p-4 lg:border-r lg:border-b-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("execution")}</h2>
          <Button asChild size="sm" variant="outline">
            <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=chats`}>{t("discussion")}</Link>
          </Button>
        </div>
        {workflow.can_start && !workflow.supports_brief_form && (
          <Button asChild size="sm">
            <Link
              href={`${ROUTES.WORKFLOW_RUNS(workflow.id)}?start=published&project=${encodeURIComponent(project.id)}`}
            >
              {t("start")}
            </Link>
          </Button>
        )}
        {workflow.can_start && workflow.supports_brief_form && root && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={starting}
            onClick={() => setStarting(!starting)}
          >
            {starting ? workspace("cancelStart") : workspace("startRound")}
          </Button>
        )}
        {workflow.can_start && workflow.supports_brief_form && (!root || starting) && (
          <form
            className="space-y-3 rounded-lg border p-3"
            onSubmit={(event) => {
              event.preventDefault();
              binding.start.mutate(
                { brief: brief.trim(), reference: reference.trim() },
                {
                  onSuccess: (run) => {
                    setRootId(run.id);
                    setRunId(null);
                    setStarting(false);
                  },
                },
              );
            }}
          >
            <h3 className="font-medium">{t("startTitle")}</h3>
            <label className="block text-sm">
              {t("brief")}
              <Textarea
                value={brief}
                onChange={(event) => setBrief(event.target.value)}
                required
                maxLength={8000}
              />
            </label>
            <label className="block text-sm">
              {t("reference")}
              <Textarea
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                maxLength={24000}
              />
            </label>
            <Button type="submit" size="sm" disabled={!brief.trim() || binding.start.isPending}>
              {t("start")}
            </Button>
            {binding.start.error && (
              <p role="alert">{getErrorMessage(binding.start.error, errors)}</p>
            )}
          </form>
        )}
        {roots.length > 0 && (
          <label className="block text-sm">
            {t("round")}
            <select
              className="bg-background mt-1 w-full rounded border p-2"
              value={root?.id ?? ""}
              onChange={(event) => {
                setRootId(event.target.value);
                setRunId(null);
              }}
            >
              {roots.map((item) => (
                <option key={item.id} value={item.id}>
                  {formatDateTime(item.created_at, locale)}
                </option>
              ))}
            </select>
          </label>
        )}
        {selected ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-medium">{label(selected)}</h3>
              <Button asChild size="sm" variant="outline">
                <Link href={ROUTES.WORKFLOW_RUN_DETAIL(selected.workflow_id, selected.id)}>
                  {workspace("openRun")}
                </Link>
              </Button>
            </div>
            <MilestoneNativeRun runId={selected.id} buildSigned={false} />
            <details className="text-sm">
              <summary className="text-muted-foreground cursor-pointer">
                {workspace("executionDetails")}
              </summary>
              <ol className="mt-2 space-y-1 text-sm">
                {chain.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="hover:underline"
                      onClick={() => setRunId(item.id)}
                    >
                      {label(item)} · {item.id.slice(0, 8)}
                    </button>
                  </li>
                ))}
              </ol>
            </details>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">{t("noRun")}</p>
        )}
      </section>
      <aside className="min-w-0 space-y-3 p-4" aria-label={t("deliverables")}>
        <h2 className="font-semibold">{t("deliverables")}</h2>
        {selected ? (
          <MilestoneNativeResults runId={selected.id} requireNote />
        ) : (
          <p className="text-muted-foreground text-sm">{t("noRun")}</p>
        )}
      </aside>
    </div>
  );
}
