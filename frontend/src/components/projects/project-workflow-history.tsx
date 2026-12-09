"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ErrorState, LoadingState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { Project } from "@/types/projects";
import { ProjectWorkflowRuns } from "./project-workflow-runs";

export function ProjectWorkflowHistory({ project }: { project: Project }) {
  const t = useTranslations("projects.workspaceV2");
  const errors = useTranslations("errors");
  const locale = useLocale();
  const history = useProjectWorkflow(project.id, { enabled: project.can_use, watch: false });
  const roots = history.data?.runs.filter((run) => run.id === run.root_run_id) ?? [];
  return (
    <div className="space-y-6">
      {project.can_use && (
        <section className="space-y-3" aria-label={t("roundHistory")}>
          <h2 className="font-semibold">{t("roundHistory")}</h2>
          {history.isLoading ? (
            <LoadingState variant="skeleton-list" rows={3} />
          ) : history.error ? (
            <ErrorState description={getErrorMessage(history.error, errors)} />
          ) : (
            <ul className="bg-card divide-y rounded-xl border">
              {roots.map((run) => (
                <li key={run.id}>
                  <Link
                    href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}
                    className="hover:bg-muted flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <span>{formatDateTime(run.created_at, locale)}</span>
                    <WorkflowRunStatusBadge status={run.status} />
                  </Link>
                </li>
              ))}
              {roots.length === 0 && (
                <li className="text-muted-foreground px-4 py-3 text-sm">{t("noRounds")}</li>
              )}
            </ul>
          )}
          {history.data?.truncated && (
            <Link
              href={ROUTES.WORKFLOW_RUNS(history.data.id)}
              className="text-primary text-sm underline"
            >
              {t("olderRounds")}
            </Link>
          )}
        </section>
      )}
      <ProjectWorkflowRuns project={project} />
    </div>
  );
}
