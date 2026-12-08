"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";

import { PageHeader } from "@/components/dashboard/page-header";
import { Button, Skeleton } from "@/components/ui";
import { ErrorState } from "@/components/states";
import { ProjectPlaytests } from "@/components/workflows/project-playtests";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { usePermissions, useWorkflows } from "@/hooks";
import { useRunHistory } from "@/hooks/use-workflow-runs";
import { ROUTES } from "@/lib/constants";
import { qk } from "@/lib/query-keys";
import { formatDateTime } from "@/lib/utils";
import { getWorkflowRunGraph, listWorkflowRunNodes } from "@/lib/workflows/runs-api";
import { pythonCallOf, stepsTaken } from "@/lib/workflows/step-data";
import { hasPublishedManualEntry, isChattable } from "@/lib/workflows/triggers";
import { isRunTerminal, type WorkflowRunRead } from "@/lib/workflows/types";
import { Perm } from "@/types/permissions";
import WorkflowManagement from "./manage/page";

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

function EmployeeWorkflows() {
  const t = useTranslations("pages.workflows");
  const tc = useTranslations("common");
  const { can } = usePermissions();
  const catalog = useWorkflows();
  const history = useRunHistory({ page: 0, mode: "real", stepTest: false });
  const available = catalog.workflows.filter(
    (w) => can(Perm.workflowsRun) && (isChattable(w) || hasPublishedManualEntry(w)),
  );
  const latest = history.runs[0];
  const latestName = catalog.workflows.find((w) => w.id === latest?.workflow_id)?.name;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={t("title")}
        actions={
          <Button variant="outline" asChild>
            <Link href={ROUTES.WORKFLOW_MANAGE}>{t("designLibrary")}</Link>
          </Button>
        }
      />
      <section aria-label={t("latestExecution")} className="bg-card rounded-xl border p-4 sm:p-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-muted-foreground text-sm font-medium">{t("latestExecution")}</h2>
          <Link
            className="text-muted-foreground text-xs hover:underline"
            href={ROUTES.WORKFLOW_ALL_RUNS}
          >
            {t("allRuns")}
          </Link>
        </div>
        {history.isLoading ? (
          <Skeleton className="mt-3 h-8 w-56" />
        ) : history.error ? (
          <ErrorState cta={{ label: tc("retry"), onClick: () => void history.refetch() }} />
        ) : latest ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2">
              <p className="font-semibold">{latestName ?? t("title")}</p>
              <RunProgress key={latest.id + latest.status} run={latest} />
            </div>
            <Button asChild variant="secondary">
              <Link href={ROUTES.WORKFLOW_RUN_DETAIL(latest.workflow_id, latest.id)}>
                {t("viewExecution")}
                <ArrowUpRight aria-hidden className="size-4" />
              </Link>
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground mt-2 text-sm">{t("noLiveRuns")}</p>
        )}
      </section>
      <section aria-label={t("availableFlows")} className="space-y-3">
        <h2 className="text-lg font-semibold">{t("availableFlows")}</h2>
        {catalog.isLoading ? (
          <Skeleton className="h-16 w-full" />
        ) : catalog.error ? (
          <ErrorState cta={{ label: tc("retry"), onClick: () => void catalog.refetch() }} />
        ) : available.length ? (
          <ul className="bg-card divide-y rounded-xl border">
            {available.map((w) => (
              <li
                key={w.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5"
              >
                <div className="min-w-0 flex-1">
                  <h3 className="font-medium">{w.name}</h3>
                  {w.description && (
                    <p className="text-muted-foreground mt-1 text-sm">{w.description}</p>
                  )}
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link
                    href={
                      isChattable(w)
                        ? ROUTES.CHAT + "?new=workflow&workflow=" + encodeURIComponent(w.id)
                        : ROUTES.WORKFLOW_RUNS(w.id) + "?start=published"
                    }
                  >
                    {t(isChattable(w) ? "launchInChat" : "launchManually")}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">{t("noRunnableFlows")}</p>
        )}
      </section>
      <ProjectPlaytests />
    </div>
  );
}

export default function WorkflowsPage() {
  const params = useSearchParams();
  const { can, isLoading } = usePermissions();
  if (
    ["status", "sort", "tag", "q", "project"].some((k) => params.has(k)) ||
    (!isLoading && !can(Perm.workflowsView))
  )
    return <WorkflowManagement />;
  if (isLoading) return <Skeleton className="h-24 w-full" />;
  return <EmployeeWorkflows />;
}
