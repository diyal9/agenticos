"use client";

import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";

import { Button, Skeleton } from "@/components/ui";
import { ErrorState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { usePermissions, useWorkflows } from "@/hooks";
import { useRunHistory } from "@/hooks/use-workflow-runs";
import { ROUTES } from "@/lib/constants";
import { qk } from "@/lib/query-keys";
import { formatDateTime } from "@/lib/utils";
import { getWorkflowRunGraph, listWorkflowRunNodes } from "@/lib/workflows/runs-api";
import { pythonCallOf, stepsTaken } from "@/lib/workflows/step-data";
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

function RunProgress({ run }: { run: WorkflowRunRead }) {
  const locale = useLocale();
  const nodes = useQuery({
    queryKey: qk.workflows.runNodes(run.id),
    queryFn: () => listWorkflowRunNodes(run.id),
    refetchInterval: isRunTerminal(run.status) ? false : 3000,
    refetchOnMount: "always",
  });
  const graph = useQuery({
    queryKey: qk.workflows.runGraph(run.id),
    queryFn: () => getWorkflowRunGraph(run.id),
  });
  const steps = stepsTaken(nodes.data?.items ?? []).filter((row) => !pythonCallOf(row));
  const step =
    steps.find((row) => ["waiting", "needs_attention", "running"].includes(row.status)) ??
    steps.at(-1);
  const label = graph.data?.nodes.find((node) => node.id === step?.node_instance_id)?.label;
  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
      <WorkflowRunStatusBadge status={run.status} />
      {label && <span>{label}</span>}
      {run.started_at && (
        <time dateTime={run.started_at}>{formatDateTime(run.started_at, locale)}</time>
      )}
    </div>
  );
}

export function EmployeeWorkflowActivity({ home = false }: { home?: boolean }) {
  const t = useTranslations("pages.workflows");
  const tc = useTranslations("common");
  const { can } = usePermissions();
  const catalog = useWorkflows();
  const personal = { page: 0, limit: 1, mode: "real", stepTest: false, mine: true } as const;
  const history = useRunHistory(personal);
  const pending = useRunHistory({ ...personal, status: ACTIVE_WORKFLOW_RUN_STATUSES });
  const canRun = can(Perm.workflowsRun);
  const visible = catalog.workflows.filter(canLaunch);
  const available = canRun ? visible : [];
  const main = home ? [] : available.filter((w) => w.tags.includes("main-entry"));
  const hasContinuations = !home && visible.some(isProjectContinuation);
  const bindings = useWorkflowLaunchCatalog(hasContinuations);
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
  const active = pending.runs[0];
  const highlighted = active ?? (latest?.status !== "succeeded" ? latest : undefined);
  const highlightedName = catalog.workflows.find((w) => w.id === highlighted?.workflow_id)?.name;
  const highlightedHeading = t(active ? "activeExecution" : "latestExecution");
  const latestName = catalog.workflows.find((w) => w.id === latest?.workflow_id)?.name;
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-6">
      {main.length > 0 && <MainEntries workflows={main} />}
      {pending.error && (
        <ErrorState
          title={t("activeExecution")}
          cta={{ label: tc("retry"), onClick: () => void pending.refetch() }}
        />
      )}
      {highlighted && !pending.error && (
        <section aria-label={highlightedHeading} className="bg-card rounded-xl border p-4 sm:px-5">
          <h2 className="text-muted-foreground text-sm font-medium">{highlightedHeading}</h2>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold">{highlightedName ?? t("title")}</p>
              <RunProgress key={highlighted.id} run={highlighted} />
            </div>
            <Button asChild size="sm" variant="secondary">
              <Link href={ROUTES.WORKFLOW_RUN_DETAIL(highlighted.workflow_id, highlighted.id)}>
                {t("viewExecution")}
                <ArrowUpRight aria-hidden className="size-4" />
              </Link>
            </Button>
          </div>
        </section>
      )}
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
      {(!latest || latest.status === "succeeded" || history.error) && (
        <section
          aria-label={t("latestExecution")}
          className="bg-card rounded-xl border px-4 py-3 sm:px-5"
        >
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-muted-foreground text-sm font-medium">{t("latestExecution")}</h2>
            {latest?.status === "succeeded" && !history.error && (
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
                  href={ROUTES.WORKFLOW_RUN_DETAIL(latest.workflow_id, latest.id) + "?tab=output"}
                >
                  {t("runResult")}
                </Link>
              </>
            )}
            {!home && (
              <Link
                href={ROUTES.WORKFLOW_ALL_RUNS}
                className="text-muted-foreground ms-auto text-xs hover:underline"
              >
                {t("allRuns")}
              </Link>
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
      {highlighted && latest?.status !== "succeeded" && !history.error && !home && (
        <Link
          className="text-muted-foreground w-fit text-xs hover:underline"
          href={ROUTES.WORKFLOW_ALL_RUNS}
        >
          {t("allRuns")}
        </Link>
      )}
    </div>
  );
}
