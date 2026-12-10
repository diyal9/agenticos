"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button, Pager } from "@/components/ui";
import { EmptyState, ErrorState, LoadingState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useProjectNativeRuns } from "@/hooks/use-project-native-runs";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { ProjectNativeRun, ProjectRunView } from "@/lib/project-workflow-runs-api";

/** A project's formal tasks are views of native runs, never duplicated task rows. */
export function ProjectNativeRuns({
  projectId,
  view,
}: {
  projectId: string;
  view: ProjectRunView;
}) {
  const t = useTranslations("projects.nativeRuns");
  const errors = useTranslations("errors");
  const [page, setPage] = useState(0);
  const query = useProjectNativeRuns(projectId, view, page);
  const roots = query.data?.items ?? [];
  const pending = roots.filter((run) => [run, ...run.children].some((item) => item.pending_action));
  const ongoing = roots.filter((run) => !pending.includes(run));
  if (query.isLoading) return <LoadingState variant="skeleton-list" rows={3} />;
  if (query.error) {
    return (
      <ErrorState
        description={getErrorMessage(query.error, errors)}
        cta={{ label: t("retry"), onClick: () => void query.refetch() }}
      />
    );
  }
  const groups =
    view === "current"
      ? [
          { title: t("pendingMe"), runs: pending },
          { title: t("ongoing"), runs: ongoing },
        ]
      : [{ title: t("history"), runs: roots }];
  const total = query.data?.total ?? 0;
  return (
    <section className="space-y-4" aria-label={t(view === "current" ? "tasks" : "history")}>
      {roots.length === 0 && (
        <EmptyState
          title={t(view === "current" ? "noCurrent" : "noHistory")}
          description={t("ownershipHint")}
        />
      )}
      {groups
        .filter((group) => group.runs.length > 0)
        .map((group) => (
          <section key={group.title} className="space-y-2" aria-label={group.title}>
            <h2 className="font-semibold">{group.title}</h2>
            <ul className="bg-card divide-y rounded-xl border">
              {group.runs.map((run) => (
                <ProjectRunRow key={run.id} run={run} />
              ))}
            </ul>
          </section>
        ))}
      {(total > 20 || page > 0) && (
        <Pager
          page={page}
          pageCount={Math.max(1, page + 1, Math.ceil(total / 20))}
          matched={total}
          total={total}
          onPage={setPage}
          counted={t("count", { count: total })}
        />
      )}
    </section>
  );
}

function ProjectRunRow({ run, child = false }: { run: ProjectNativeRun; child?: boolean }) {
  const t = useTranslations("projects.nativeRuns");
  const locale = useLocale();
  const actionRun = run.children.find((item) => item.pending_action) ?? run;
  return (
    <li className={child ? "ml-4 border-l" : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 space-y-1">
          <h3 className="font-medium break-words">{run.workflow_name}</h3>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <WorkflowRunStatusBadge status={run.status} />
            <time dateTime={run.created_at}>{formatDateTime(run.created_at, locale)}</time>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {run.can_open_conversation && run.source_conversation_id && (
            <Button size="sm" variant="outline" asChild>
              <Link
                href={`${ROUTES.CHAT}?id=${encodeURIComponent(run.source_conversation_id)}&workflowRun=${encodeURIComponent(run.id)}`}
              >
                {t("sourceConversation")}
              </Link>
            </Button>
          )}
          <Button size="sm" variant={run.pending_action ? "default" : "outline"} asChild>
            <Link href={ROUTES.WORKFLOW_RUN_DETAIL(actionRun.workflow_id, actionRun.id)}>
              {t(run.pending_action ? "handle" : "viewExecution")}
            </Link>
          </Button>
        </div>
      </div>
      {run.children.length > 0 && (
        <ul>
          {run.children.map((item) => (
            <ProjectRunRow key={item.id} run={item} child />
          ))}
        </ul>
      )}
    </li>
  );
}
