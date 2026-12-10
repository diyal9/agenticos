"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { ArrowRight } from "lucide-react";
import { ErrorState, LoadingState } from "@/components/states";
import { ContinuationActions } from "@/components/workflows/workflow-launch-catalog";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { useProjectMilestoneRuns } from "@/hooks/use-project-milestone-runs";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { useProjectWorkflowEntries } from "@/hooks/use-project-workflow-entries";
import { useProjectFlowDetails } from "@/hooks/use-project-flow";
import { nextMilestone, signed, milestoneHref, signoffFor } from "@/lib/project-flow-items";
import { usePermissions } from "@/hooks/use-permissions";
import { Perm } from "@/types/permissions";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { currentProjectStage, projectWorkflowHref } from "@/lib/project-workflow-navigation";
import type { Project } from "@/types/projects";
import type { DeliverableVersion } from "@/lib/project-flow-api";

function latestSignoff(item: DeliverableVersion) {
  return (
    item.decisions
      .filter(
        (decision) => decision.dimension === signoffFor(item) && decision.verdict === "accepted",
      )
      .map((decision) => decision.created_at)
      .sort()
      .at(-1) ?? item.created_at
  );
}

/** Project-scoped status never implies the viewer is an approval's assignee. */
export function ProjectProgressOverview({ project }: { project: Project }) {
  const t = useTranslations("projects.workspaceV2");
  const tw = useTranslations("pages.workflows");
  const prod = useTranslations("projects.production");
  const flow = useProjectFlowDetails(project.id);
  const milestone = flow.data ? nextMilestone(flow.data.nodes) : undefined;
  const accepted = flow.data?.nodes
    .flatMap((node) => node.deliverables.filter(signed).map((item) => ({ node, item })))
    .sort((a, b) => latestSignoff(b.item).localeCompare(latestSignoff(a.item)))[0];
  const errors = useTranslations("errors");
  const { can } = usePermissions();
  const entries = useProjectWorkflowEntries(project.id, can(Perm.workflowsView));
  const journey = useProjectWorkflow(project.id, {
    enabled: project.can_use && can(Perm.workflowsView),
  });
  const rows = [...entries.entries.values()];
  const milestones = useProjectMilestoneRuns(
    project.id,
    project.can_use && can(Perm.workflowsView),
  );
  const journeyRuns = journey.data?.runs ?? [];
  const stage = currentProjectStage(journeyRuns);
  const currentChain = new Set(
    journeyRuns.filter((run) => run.root_run_id === stage?.root_run_id).map((run) => run.id),
  );
  const active = rows
    .filter(({ binding }) => binding.active_run && !currentChain.has(binding.active_run.id))
    .sort(
      (a, b) =>
        Number(b.binding.active_run?.status === "waiting_approval") -
        Number(a.binding.active_run?.status === "waiting_approval"),
    );
  const results = rows.filter(({ binding }) => binding.latest_result);
  const stageName = rows.find(({ workflow }) => workflow.id === stage?.workflow_id)?.workflow.name;
  const milestoneActive = milestones.active.filter(
    (run) =>
      !currentChain.has(run.id) && !active.some(({ binding }) => binding.active_run?.id === run.id),
  );
  const hasActive = Boolean(stage || active.length > 0 || milestoneActive.length > 0);
  if (entries.isLoading) return <LoadingState variant="skeleton-list" rows={3} />;
  if (entries.error)
    return (
      <ErrorState
        description={getErrorMessage(entries.error, errors)}
        cta={{ label: t("retry"), onClick: () => void entries.retry() }}
      />
    );
  return (
    <div className="space-y-6">
      <section aria-label={t("attention")} className="space-y-3">
        <h2 className="text-lg font-semibold">{t("attention")}</h2>
        {journey.error && (
          <ErrorState
            description={getErrorMessage(journey.error, errors)}
            cta={{ label: t("retry"), onClick: () => void journey.refetch() }}
          />
        )}
        {milestones.error && <ErrorState description={getErrorMessage(milestones.error, errors)} />}
        {hasActive ? (
          <ul className="bg-card divide-y rounded-xl border">
            {stage && (
              <li className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="space-y-1">
                  <p className="font-medium">{stageName ?? journey.data?.name}</p>
                  <WorkflowRunStatusBadge status={stage.status} />
                  <RunHandoff runId={stage.id} status={stage.status} projectRun />
                </div>
                <Button asChild size="sm">
                  <Link href={projectWorkflowHref(project.id, stage.id)}>
                    {tw(stage.status === "waiting_approval" ? "viewApproval" : "viewExecution")}
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </li>
            )}
            {milestoneActive.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <span className="font-medium">{milestones.workflow?.name}</span>
                <WorkflowRunStatusBadge status={run.status} />
                <Button asChild size="sm">
                  <Link href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}>
                    {tw("viewExecution")}
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
              </li>
            ))}
            {active.map(({ workflow, binding }) => (
              <li
                key={workflow.id}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <span className="font-medium">{workflow.name}</span>
                <ContinuationActions
                  workflow={workflow}
                  binding={{
                    ...binding,
                    unscoped_active_run: null,
                    unscoped_result: null,
                    latest_result: null,
                  }}
                  canRun={can(Perm.workflowsRun)}
                  showStart={false}
                />
              </li>
            ))}
          </ul>
        ) : journey.isLoading || milestones.isLoading ? (
          <LoadingState variant="skeleton-list" rows={1} />
        ) : (
          !journey.error &&
          !milestones.error && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
              <p className="text-muted-foreground text-sm">{t("noPending")}</p>
              {journey.data && (
                <Button asChild size="sm" variant={journey.data.can_start ? "default" : "outline"}>
                  <Link href={projectWorkflowHref(project.id)}>
                    {journey.data.can_start ? tw("launchManually") : t("currentExecution")}
                    <ArrowRight aria-hidden />
                  </Link>
                </Button>
              )}
            </div>
          )
        )}
      </section>
      {flow.isLoading ? (
        <LoadingState variant="skeleton-list" rows={1} />
      ) : flow.error ? (
        <ErrorState
          description={getErrorMessage(flow.error, errors)}
          cta={{ label: t("retry"), onClick: () => void flow.refetch() }}
        />
      ) : (
        milestone &&
        !hasActive && (
          <section className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
            <div className="space-y-1">
              <h2 className="text-muted-foreground text-sm font-medium">{t("currentMilestone")}</h2>
              {milestone.owner_name && (
                <p className="text-muted-foreground text-sm">
                  {t("owner", { name: milestone.owner_name })}
                </p>
              )}
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link href={milestoneHref(project.id, milestone.key)}>
                {prod(`stages.${milestone.key}`)}
                <ArrowRight aria-hidden />
              </Link>
            </Button>
            {accepted && (
              <p className="text-sm">
                <Link
                  className="underline underline-offset-4"
                  href={milestoneHref(project.id, accepted.node.key, accepted.item.id)}
                >
                  {t("latestAccepted", { version: accepted.item.version })}
                </Link>
              </p>
            )}
          </section>
        )
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" asChild>
          <Link href={ROUTES.PROJECT_DETAIL(project.id) + "?tab=chats"}>{t("discussion")}</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={ROUTES.PROJECT_DETAIL(project.id) + "?tab=files"}>{t("files")}</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={ROUTES.PROJECT_DETAIL(project.id) + "?tab=production"}>
            {t("milestones")}
          </Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href={ROUTES.PROJECT_DETAIL(project.id) + "?tab=tasks"}>{t("tasks")}</Link>
        </Button>
      </div>
      {results.length > 0 && (
        <section aria-label={t("recentResults")} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t("recentResults")}</h2>
            <Link
              href={ROUTES.PROJECT_DETAIL(project.id) + "?tab=runs"}
              className="text-muted-foreground text-sm hover:underline"
            >
              {t("history")}
            </Link>
          </div>
          <ul className="bg-card divide-y rounded-xl border">
            {results.map(({ workflow, binding }) => (
              <li
                key={workflow.id}
                className="flex flex-wrap items-center justify-between gap-4 p-4"
              >
                <span className="font-medium">{workflow.name}</span>
                <ContinuationActions
                  workflow={workflow}
                  binding={{
                    ...binding,
                    active_run: null,
                    unscoped_active_run: null,
                    unscoped_result: null,
                  }}
                  canRun={false}
                  showStart={false}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
