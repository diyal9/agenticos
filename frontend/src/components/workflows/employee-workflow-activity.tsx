"use client";

import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { ArrowRight, ArrowUpRight, ChevronRight } from "lucide-react";

import { Button, Skeleton } from "@/components/ui";
import { ErrorState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { usePermissions, useWorkflows } from "@/hooks";
import { useRunHistory } from "@/hooks/use-workflow-runs";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { ROUTES } from "@/lib/constants";
import { currentProjectStage, projectWorkflowHref } from "@/lib/project-workflow-navigation";
import { formatDateTime } from "@/lib/utils";
import { useWorkflowLaunchCatalog } from "@/hooks/use-workflows";
import {
  canLaunch,
  groupLaunchEntries,
  isProjectContinuation,
  MainEntries,
  OrdinaryEntries,
  ProjectEntries,
} from "./workflow-launch-catalog";
import {
  ACTIVE_WORKFLOW_RUN_STATUSES,
  isRunTerminal,
  type WorkflowRunRead,
} from "@/lib/workflows/types";
import { hasPublishedManualEntry } from "@/lib/workflows/triggers";
import { Perm } from "@/types/permissions";

function ActiveExecution({
  run,
  name,
  project,
  stageNames,
}: {
  run: WorkflowRunRead;
  name: string;
  project?: { id: string; name: string };
  stageNames: Map<string, string>;
}) {
  const t = useTranslations("pages.workflows");
  const locale = useLocale();
  const binding = useProjectWorkflow(project?.id ?? "", {
    enabled: Boolean(project),
  });
  const chain = binding.data?.runs.filter((stage) => stage.root_run_id === run.id) ?? [];
  const stage = currentProjectStage(chain);
  const current = stage ?? run;
  const workspace = project && stage ? projectWorkflowHref(project.id, stage.id) : null;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
      <div className="min-w-0 space-y-1">
        <p className="font-medium break-words">{project?.name ?? name}</p>
        {project && (
          <p className="text-muted-foreground text-xs">
            {stageNames.get(current.workflow_id) ?? name}
          </p>
        )}
        <WorkflowRunStatusBadge status={current.status} />
        <RunHandoff runId={current.id} status={current.status} projectRun />
        {run.started_at && (
          <time className="text-muted-foreground block text-xs" dateTime={run.started_at}>
            {formatDateTime(run.started_at, locale)}
          </time>
        )}
      </div>
      <Button asChild size="sm" variant="outline">
        <Link href={workspace ?? ROUTES.WORKFLOW_RUN_DETAIL(current.workflow_id, current.id)}>
          {t(workspace && current.status === "waiting_approval" ? "viewApproval" : "viewExecution")}
          <ArrowRight aria-hidden />
        </Link>
      </Button>
    </li>
  );
}

export function EmployeeWorkflowActivity({ home = false }: { home?: boolean }) {
  const t = useTranslations("pages.workflows");
  const tc = useTranslations("common");
  const inbox = useTranslations("inbox");
  const { can } = usePermissions();
  const catalog = useWorkflows();
  const personal = { page: 0, limit: 1, mode: "real", stepTest: false, mine: true } as const;
  const history = useRunHistory(personal);
  const pending = useRunHistory({
    ...personal,
    limit: home ? 1 : 5,
    status: ACTIVE_WORKFLOW_RUN_STATUSES,
  });
  const canRun = can(Perm.workflowsRun);
  const visible = catalog.workflows.filter(canLaunch);
  const available = canRun ? visible : [];
  const main = home ? [] : available.filter((w) => w.tags.includes("main-entry"));
  const hasContinuations = !home && visible.some(isProjectContinuation);
  const bindings = useWorkflowLaunchCatalog(hasContinuations || (!home && pending.runs.length > 0));
  const { projects, ordinary } = groupLaunchEntries(
    visible,
    bindings.error ? [] : (bindings.data?.bindings ?? []),
  );
  // Pending or failed lookup is distinct from an authoritative empty binding list.
  const general = !canRun
    ? []
    : home
      ? available.slice(0, 3)
      : hasContinuations && (bindings.error || !bindings.data)
        ? ordinary.filter((w) => !isProjectContinuation(w) || !hasPublishedManualEntry(w))
        : ordinary;
  const showGeneral =
    general.length > 0 ||
    catalog.isLoading ||
    Boolean(catalog.error) ||
    (!main.length &&
      !projects.length &&
      (!hasContinuations || (!bindings.isLoading && !bindings.error)));
  const latest = history.runs[0];
  const stageNames = new Map(catalog.workflows.map((workflow) => [workflow.id, workflow.name]));
  const projectByRun = new Map(
    (bindings.error ? [] : (bindings.data?.bindings ?? [])).flatMap((binding) =>
      binding.active_run
        ? [[binding.active_run.id, { id: binding.project_id, name: binding.project_name }] as const]
        : [],
    ),
  );
  const latestName = catalog.workflows.find((w) => w.id === latest?.workflow_id)?.name;
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-6">
      <div
        className={
          main.length > 0
            ? "grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)]"
            : undefined
        }
      >
        <section aria-labelledby="workflow-active-title" className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="workflow-active-title" className="text-lg font-semibold">
              {t("activeExecution")}
            </h2>
            {!home && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <Link href={ROUTES.INBOX} className="text-muted-foreground text-sm hover:underline">
                  {inbox("title")}
                </Link>
                <Link
                  href={ROUTES.WORKFLOW_ALL_RUNS}
                  className="text-muted-foreground inline-flex items-center gap-1 text-sm hover:underline"
                >
                  {t("allRuns")} <ChevronRight aria-hidden className="size-4" />
                </Link>
              </div>
            )}
          </div>
          {pending.error ? (
            <ErrorState cta={{ label: tc("retry"), onClick: () => void pending.refetch() }} />
          ) : pending.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : pending.runs.length ? (
            <ul className="bg-card divide-y rounded-xl border">
              {pending.runs.map((run) => (
                <ActiveExecution
                  key={run.id}
                  run={run}
                  name={stageNames.get(run.workflow_id) ?? t("title")}
                  project={projectByRun.get(run.id)}
                  stageNames={stageNames}
                />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground bg-card rounded-xl border px-4 py-5 text-sm">
              {t("noActiveExecution")}
            </p>
          )}
        </section>
        {main.length > 0 && <MainEntries workflows={main} />}
      </div>
      {hasContinuations && bindings.isLoading && <Skeleton className="h-16 w-full" />}
      {hasContinuations && bindings.error && (
        <ErrorState
          description={t("bindingError")}
          cta={{ label: tc("retry"), onClick: () => void bindings.refetch() }}
        />
      )}
      {!home && projects.length > 0 && <ProjectEntries projects={projects} canRun={canRun} />}
      {showGeneral && (
        <section aria-label={t("availableFlows")} className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">{t("availableFlows")}</h2>
            {home && available.length > 3 && (
              <Link
                href={ROUTES.WORKFLOWS}
                className="text-muted-foreground text-sm hover:underline"
              >
                {t("title")} <ArrowUpRight className="inline size-4" aria-hidden />
              </Link>
            )}
          </div>
          {catalog.isLoading ? (
            <Skeleton className="h-16 w-full" />
          ) : catalog.error ? (
            <ErrorState cta={{ label: tc("retry"), onClick: () => void catalog.refetch() }} />
          ) : general.length > 0 ? (
            <OrdinaryEntries workflows={general} />
          ) : (
            <p className="text-muted-foreground text-sm">{t("noRunnableFlows")}</p>
          )}
        </section>
      )}
      {(!latest || isRunTerminal(latest.status) || history.error) && (
        <section
          aria-label={t("latestExecution")}
          className="bg-card rounded-xl border px-4 py-3 sm:px-5"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-muted-foreground text-sm font-medium">{t("latestExecution")}</h2>
            {latest && isRunTerminal(latest.status) && !history.error && (
              <>
                <span className="min-w-0 truncate text-sm font-medium">
                  {latestName ?? t("title")}
                </span>
                <WorkflowRunStatusBadge status={latest.status} />
                {latest.started_at && (
                  <time className="text-muted-foreground text-xs" dateTime={latest.started_at}>
                    {formatDateTime(latest.started_at, locale)}
                  </time>
                )}
                <Link
                  className="text-sm underline-offset-4 hover:underline"
                  href={
                    ROUTES.WORKFLOW_RUN_DETAIL(latest.workflow_id, latest.id) +
                    (latest.status === "succeeded" ? "?tab=output" : "")
                  }
                >
                  {t(latest.status === "succeeded" ? "runResult" : "viewExecution")}
                </Link>
              </>
            )}
          </div>
          {history.isLoading ? (
            <Skeleton className="mt-3 h-8 w-56" />
          ) : history.error ? (
            <ErrorState cta={{ label: tc("retry"), onClick: () => void history.refetch() }} />
          ) : !latest ? (
            <p className="text-muted-foreground mt-2 text-sm">{t("noLiveRuns")}</p>
          ) : null}
        </section>
      )}
    </div>
  );
}
