"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, FolderOpen, GitBranch } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ErrorState } from "@/components/states";
import { Skeleton } from "@/components/ui";
import { usePermissions } from "@/hooks/use-permissions";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { useUrlState } from "@/hooks/use-url-state";
import { ROUTES } from "@/lib/constants";
import type { ProjectWorkflowRun } from "@/lib/project-workflow-api";
import { currentProjectStage, projectWorkflowHref } from "@/lib/project-workflow-navigation";
import { qk } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { listRunApprovals } from "@/lib/workflows/approvals-api";
import { isRunTerminal, type WorkflowRead, type WorkflowRunStatus } from "@/lib/workflows/types";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import { RunHandoff } from "./runs/run-handoff";
import { RUN_DOT } from "./runs/run-status";

const groups = [
  {
    title: "productApprovalWorkflows",
    stages: [
      ["01", "stageIntake"],
      ["02", "stagePlaytest"],
      ["03", "stageProjectLock"],
      ["04", "stageHandoff"],
    ],
  },
  {
    title: "productionStages",
    stages: [["05", "stageImplementation"]],
  },
] as const;

function projectStage(workflow: WorkflowRead | undefined) {
  return workflow?.tags.find((tag) => /^(product|project)-stage-0[1-5]$/.test(tag))?.slice(-2);
}

interface StageExecution {
  id: string;
  href: string;
  status: WorkflowRunStatus;
}

function stageExecutions(
  projectId: string,
  root: ProjectWorkflowRun | undefined,
  runs: ProjectWorkflowRun[],
  bindings: WorkflowProjectBinding[],
  byId: Map<string, WorkflowRead>,
) {
  const stages = new Map<string, StageExecution>();
  // Legacy projects used separate continuations after their original entrypoint failed.
  // During a live or modern attempt, show its own chain and retry lineage only.
  const legacyHistory =
    root &&
    isRunTerminal(root.status) &&
    byId.get(root.workflow_id)?.tags.includes("project-stage-01");
  if (root) {
    const seen = new Set<string>();
    let attempt: ProjectWorkflowRun | undefined = root;
    while (attempt && !seen.has(attempt.id)) {
      const id: string = attempt.id;
      const retryId: string | null = attempt.retry_of_run_id;
      seen.add(id);
      const chain = runs.filter(
        (run) => run.root_run_id === id && (id === root.id || run.status === "succeeded"),
      );
      const ordered = [...chain].sort(
        (left, right) =>
          Number(isRunTerminal(left.status)) - Number(isRunTerminal(right.status)) ||
          right.created_at.localeCompare(left.created_at),
      );
      for (const run of ordered) {
        const slot = projectStage(byId.get(run.workflow_id));
        if (slot && !stages.has(slot)) {
          stages.set(slot, {
            id: run.id,
            status: run.status,
            href: projectWorkflowHref(projectId, run.id),
          });
        }
      }
      attempt = retryId
        ? runs.find((run) => run.id === retryId && run.id === run.root_run_id)
        : undefined;
    }
    if (!legacyHistory) return stages;
  }

  // The catalog has already scoped these runs to the project and the caller.
  const scoped = bindings
    .filter((binding) => binding.project_id === projectId)
    .flatMap((binding) => {
      const slot = projectStage(byId.get(binding.workflow_id));
      const run = binding.active_run ?? binding.latest_result;
      if (!slot || !run) return [];
      if (root && (!run.created_at || Date.parse(run.created_at) < Date.parse(root.created_at))) {
        return [];
      }
      return [{ slot, workflowId: binding.workflow_id, run }];
    })
    .sort(
      (left, right) =>
        Number(isRunTerminal(left.run.status)) - Number(isRunTerminal(right.run.status)) ||
        Number(right.run.status === "succeeded") - Number(left.run.status === "succeeded") ||
        Number(left.run.status === "cancelled") - Number(right.run.status === "cancelled") ||
        (right.run.created_at ?? "").localeCompare(left.run.created_at ?? ""),
    );
  for (const { slot, workflowId, run } of scoped) {
    const prior = stages.get(slot);
    if (!prior || (prior.status !== "succeeded" && run.status === "succeeded")) {
      stages.set(slot, {
        id: run.id,
        status: run.status,
        href:
          ROUTES.WORKFLOW_RUN_DETAIL(workflowId, run.id) +
          (run.status === "succeeded" ? "?tab=output" : ""),
      });
    }
  }
  return stages;
}

function StageStatus({ execution }: { execution: StageExecution }) {
  const t = useTranslations("pages.workflows");
  const { can } = usePermissions();
  const waiting = execution.status === "waiting_approval" && can("approvals:decide");
  const approvals = useQuery({
    queryKey: qk.workflows.runApprovals(execution.id),
    queryFn: () => listRunApprovals(execution.id),
    enabled: waiting,
    refetchInterval: waiting ? 5000 : false,
  });
  const myApproval = waiting
    ? approvals.data?.items.find((item) => item.status === "pending" && item.can_decide === true)
    : undefined;
  return (
    <>
      <span
        className={cn(
          "flex items-center gap-1.5 text-xs",
          myApproval ? "text-foreground font-semibold" : "text-muted-foreground",
        )}
      >
        <span
          aria-hidden
          className={cn("size-1.5 shrink-0 rounded-full", RUN_DOT[execution.status])}
        />
        {myApproval ? t("stageMyApproval") : t(`runStatus.${execution.status}`)}
      </span>
      {myApproval?.title ? (
        <span className="text-muted-foreground line-clamp-2 text-xs">{myApproval.title}</span>
      ) : (
        <RunHandoff runId={execution.id} status={execution.status} compact />
      )}
    </>
  );
}

export function ProjectWorkflowStages({
  projects,
  workflows,
  bindings,
}: {
  projects: readonly [WorkflowProjectBinding, ...WorkflowProjectBinding[]];
  workflows: WorkflowRead[];
  bindings: WorkflowProjectBinding[];
}) {
  const t = useTranslations("pages.workflows");
  const tc = useTranslations("common");
  const [projectId, setProject] = useUrlState("workflowProject");
  const project = projects.find((item) => item.project_id === projectId) ?? projects[0];
  const projectRun = useProjectWorkflow(project.project_id);
  const byId = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const runs = projectRun.data?.runs ?? [];
  const roots = runs.filter((run) => run.id === run.root_run_id);
  const root = roots.find((run) => !isRunTerminal(run.status)) ?? roots[0];
  const stages = stageExecutions(project.project_id, root, runs, bindings, byId);
  const active = currentProjectStage(runs.filter((run) => run.root_run_id === root?.id));
  const handoff =
    active && !projectStage(byId.get(active.workflow_id))
      ? {
          id: active.id,
          status: active.status,
          href: projectWorkflowHref(project.project_id, active.id),
        }
      : null;

  return (
    <section
      aria-label={t("projectEntries")}
      className="bg-card @container overflow-hidden rounded-xl border"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
        <div
          role="group"
          aria-label={t("projectEntries")}
          className="bg-muted/60 flex max-w-full flex-wrap gap-1 rounded-lg p-1"
        >
          {projects.map((entry) => (
            <button
              type="button"
              key={entry.project_id}
              aria-pressed={entry.project_id === project.project_id}
              onClick={() => setProject(entry.project_id)}
              className="text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground focus-visible:ring-ring inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none aria-pressed:shadow-xs"
            >
              <FolderOpen aria-hidden className="size-3.5 shrink-0" />
              {entry.project_name}
            </button>
          ))}
        </div>
        <Link
          href={projectWorkflowHref(project.project_id)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
        >
          {t("openProjectWorkflow")} <ArrowUpRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      {projectRun.error ? (
        <ErrorState cta={{ label: tc("retry"), onClick: () => void projectRun.refetch() }} />
      ) : projectRun.isPending ? (
        <div className="p-5" role="status">
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <>
          <div className="divide-y @4xl:grid @4xl:grid-cols-5 @4xl:divide-x @4xl:divide-y-0">
            {groups.map(({ title, stages: slots }) => (
              <section
                key={title}
                aria-label={t(title)}
                className={slots.length > 1 ? "min-w-0 @4xl:col-span-4" : "min-w-0"}
              >
                <h3 className="text-muted-foreground flex items-center gap-2 px-4 pt-3 text-xs font-medium">
                  {t(title)}
                  {slots.length > 1 &&
                    byId.get(project.workflow_id)?.tags.includes("rehearsal") && (
                      <span className="bg-muted rounded px-1.5 py-0.5">{t("stageRehearsal")}</span>
                    )}
                </h3>
                <ol
                  className={cn(
                    "grid gap-0.5 p-2",
                    slots.length > 1 && "@md:grid-cols-2 @4xl:grid-cols-4",
                  )}
                >
                  {slots.map(([number, label]) => {
                    const execution = stages.get(number);
                    const current =
                      execution &&
                      (execution.id === active?.id || !isRunTerminal(execution.status));
                    const content = (
                      <>
                        <div className="flex min-w-0 items-start gap-2">
                          {/* i18n-exempt: the stage number identifies the workflow slot. */}
                          <span
                            className={cn(
                              "bg-muted text-muted-foreground grid size-6 shrink-0 place-items-center rounded-md text-xs tabular-nums",
                              current && "bg-card text-foreground",
                            )}
                          >
                            {number}
                          </span>
                          <span className="min-w-0 pt-0.5 text-sm leading-5 font-medium">
                            {t(label)}
                          </span>
                          {execution && (
                            <ArrowUpRight
                              aria-hidden
                              className="text-muted-foreground mt-0.5 ml-auto size-3.5 shrink-0"
                            />
                          )}
                        </div>
                        <div className="min-w-0 space-y-1 pl-8">
                          {execution ? (
                            <StageStatus execution={execution} />
                          ) : (
                            <span className="text-muted-foreground text-xs">{t("stageNoRun")}</span>
                          )}
                        </div>
                      </>
                    );
                    const style = cn(
                      "flex size-full min-h-16 flex-col gap-1 rounded-lg px-2 py-2 @4xl:min-h-20",
                      current && "bg-muted/65",
                    );
                    return (
                      <li key={number}>
                        {execution ? (
                          <Link
                            href={execution.href}
                            aria-current={current ? "step" : undefined}
                            className={cn(
                              style,
                              "hover:bg-muted focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
                            )}
                          >
                            {content}
                          </Link>
                        ) : (
                          <div className={style}>{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
          {handoff && (
            <Link
              href={handoff.href}
              className="hover:bg-muted/60 flex items-center gap-3 border-t px-4 py-2.5 sm:px-5"
            >
              <GitBranch aria-hidden className="text-muted-foreground size-4 shrink-0" />
              <div className="min-w-0 flex-1 space-y-1">
                <StageStatus execution={handoff} />
              </div>
              <ArrowUpRight aria-hidden className="text-muted-foreground size-4 shrink-0" />
            </Link>
          )}
        </>
      )}
    </section>
  );
}

/** Pick the published workflow for each stage. A formal entry takes priority over a rehearsal. */
function publishedStages(workflows: WorkflowRead[]) {
  const stages = new Map<string, WorkflowRead>();
  for (const workflow of workflows) {
    if (!workflow.current_version_id || workflow.status === "archived") continue;
    if (workflow.tags.includes("internal-validation")) continue;
    const tag = workflow.tags.find((value) => /^product-stage-0[1-5]$/.test(value));
    if (!tag) continue;
    const number = tag.slice(-2);
    const prior = stages.get(number);
    if (!prior || (prior.tags.includes("rehearsal") && !workflow.tags.includes("rehearsal"))) {
      stages.set(number, workflow);
    }
  }
  return groups
    .map(({ title, stages: slots }) => ({
      title,
      entries: slots.flatMap(([number, label]) => {
        const workflow = stages.get(number);
        return workflow ? [{ number, label, workflow }] : [];
      }),
    }))
    .filter(({ entries }) => entries.length > 0);
}

export function WorkflowStageOverview({ workflows }: { workflows: WorkflowRead[] }) {
  const t = useTranslations("pages.workflows");
  const configured = publishedStages(workflows);
  if (!configured.length) return null;

  return (
    <section aria-labelledby="workflow-overview-title" className="space-y-2.5">
      <h2 id="workflow-overview-title" className="text-lg font-semibold">
        {t("stageOverview")}
      </h2>
      <div
        className={
          configured.length === 2
            ? "bg-border grid gap-px overflow-hidden rounded-xl border md:grid-cols-[minmax(0,4fr)_minmax(9.5rem,1fr)]"
            : "overflow-hidden rounded-xl border"
        }
      >
        {configured.map(({ title, entries }) => (
          <section key={title} aria-label={t(title)} className="bg-card flex min-w-0 flex-col">
            <h3 className="bg-muted/40 text-muted-foreground flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-4 py-2 text-xs font-medium sm:px-5">
              {t(title)}
              {entries.every(({ workflow }) => workflow.tags.includes("rehearsal")) && (
                <span>{t("stageRehearsal")}</span>
              )}
            </h3>
            <ol
              className={
                entries.length > 1
                  ? "grid flex-1 grid-cols-2 md:grid-cols-4"
                  : "flex flex-1 flex-col"
              }
            >
              {entries.map(({ number, label, workflow }) => (
                <li key={number} className="flex min-w-0 flex-1">
                  <Link
                    href={ROUTES.WORKFLOW_RUNS(workflow.id)}
                    title={workflow.name}
                    className="hover:bg-muted/60 focus-visible:ring-ring flex w-full min-w-0 items-baseline gap-2 px-4 py-3 text-sm focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset md:px-3 lg:px-5"
                  >
                    {/* i18n-exempt: a stage number identifies the workflow slot. */}
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {number}
                    </span>
                    <span className="font-medium break-words">{t(label)}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </section>
  );
}
