"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ErrorState, LoadingState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useProjectMilestoneRuns } from "@/hooks/use-project-milestone-runs";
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
  const milestones = useProjectMilestoneRuns(project.id, project.can_use);
  const roots = history.data?.runs.filter((run) => run.id === run.root_run_id) ?? [];
  const milestoneRuns = milestones.runs.filter((run) => !roots.some((root) => root.id === run.id));
  return (
    <div className="space-y-6">
      {project.can_use && (history.isLoading || history.error || roots.length > 0) && (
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
                    <span>{run.created_at ? formatDateTime(run.created_at, locale) : "—"}</span>
                    <WorkflowRunStatusBadge status={run.status} />
                  </Link>
                </li>
              ))}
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
      {milestones.error && <ErrorState description={getErrorMessage(milestones.error, errors)} />}
      {milestones.isLoading && <LoadingState variant="skeleton-list" rows={1} />}
      {milestoneRuns.length > 0 && (
        <section className="space-y-3" aria-label={t("milestones")}>
          <h2 className="font-semibold">{t("milestones")}</h2>
          <ul className="bg-card divide-y rounded-xl border">
            {milestoneRuns.map((run) => (
              <li key={run.id}>
                <Link
                  href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id) + "?tab=output"}
                  className="hover:bg-muted flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <span>
                    {milestones.workflow?.name} ·{" "}
                    {run.created_at ? formatDateTime(run.created_at, locale) : "—"}
                  </span>
                  <WorkflowRunStatusBadge status={run.status} />
                </Link>
              </li>
            ))}
          </ul>
          {milestones.truncated && milestones.workflow && (
            <Link
              href={ROUTES.WORKFLOW_RUNS(milestones.workflow.id)}
              className="text-primary text-sm underline"
            >
              {t("olderRounds")}
            </Link>
          )}
        </section>
      )}
      <ProjectWorkflowRuns
        project={project}
        hasOtherRuns={roots.length > 0 || milestoneRuns.length > 0}
      />
    </div>
  );
}
