"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, FolderOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useConversationStore } from "@/stores";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { ROUTES } from "@/lib/constants";
import { hasPublishedManualEntry, isChattable } from "@/lib/workflows/triggers";
import type { WorkflowRead } from "@/lib/workflows/types";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";

export const canLaunch = (workflow: WorkflowRead) =>
  isChattable(workflow) || hasPublishedManualEntry(workflow);

export const isProjectContinuation = (workflow: WorkflowRead) =>
  !workflow.tags.includes("main-entry") && workflow.tags.includes("project-continuation");

export const isValidationWorkflow = (workflow: WorkflowRead) =>
  workflow.tags.includes("rehearsal") || workflow.tags.includes("internal-validation");

function startHref(workflow: WorkflowRead) {
  return isChattable(workflow)
    ? ROUTES.CHAT + "?new=workflow&workflow=" + encodeURIComponent(workflow.id)
    : ROUTES.WORKFLOW_RUNS(workflow.id) + "?start=published";
}

export function ContinuationActions({
  workflow,
  binding,
  canRun,
  showStart = true,
}: {
  workflow: WorkflowRead;
  binding: WorkflowProjectBinding;
  canRun: boolean;
  showStart?: boolean;
}) {
  const t = useTranslations("pages.workflows");
  const active = binding.active_run ?? binding.unscoped_active_run;
  const result = binding.latest_result ?? binding.unscoped_result;
  const status = active ?? result;
  const canStart = showStart && canRun && binding.can_start && hasPublishedManualEntry(workflow);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {status && (
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
          {active
            ? t(binding.active_run ? "projectPending" : "unscopedPending")
            : binding.latest_result
              ? t("projectResult")
              : null}
          <WorkflowRunStatusBadge status={status.status} />
        </span>
      )}
      {(active || canStart) && (
        <Button asChild variant="outline" size="sm">
          <Link
            href={
              active
                ? ROUTES.WORKFLOW_RUN_DETAIL(workflow.id, active.id)
                : ROUTES.WORKFLOW_RUNS(workflow.id) +
                  "?start=published&project=" +
                  encodeURIComponent(binding.project_id)
            }
          >
            {t(active ? "viewExecution" : "launchManually")}
          </Link>
        </Button>
      )}
      {result && (
        <Link
          className="text-muted-foreground text-sm underline-offset-4 hover:underline"
          href={ROUTES.WORKFLOW_RUN_DETAIL(workflow.id, result.id) + "?tab=output"}
        >
          {t(binding.latest_result ? "runResult" : "unscopedResult")}
        </Link>
      )}
    </div>
  );
}

export function MainEntries({ workflows }: { workflows: WorkflowRead[] }) {
  const t = useTranslations("pages.workflows");
  const title = t("mainEntries");
  return (
    <section aria-label={title} className="space-y-2.5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul className="bg-card divide-y rounded-xl border">
        {workflows.map((workflow) => (
          <LaunchEntry key={workflow.id} workflow={workflow} showStages />
        ))}
      </ul>
    </section>
  );
}

export function groupLaunchEntries(workflows: WorkflowRead[], bindings: WorkflowProjectBinding[]) {
  const continuations = new Map(workflows.filter(isProjectContinuation).map((w) => [w.id, w]));
  const assigned = new Set<string>();
  const projects = new Map<
    string,
    {
      id: string;
      name: string;
      workflows: { workflow: WorkflowRead; binding: WorkflowProjectBinding }[];
    }
  >();
  for (const binding of bindings) {
    const workflow = continuations.get(binding.workflow_id);
    if (!workflow) continue;
    // Only manual starts can carry a verified project ID. Chat-only tools keep
    // their ordinary start, with a project row only when there is work to open.
    if (hasPublishedManualEntry(workflow)) assigned.add(workflow.id);
    else if (
      !binding.active_run &&
      !binding.latest_result &&
      !binding.unscoped_active_run &&
      !binding.unscoped_result
    )
      continue;
    const group = projects.get(binding.project_id) ?? {
      id: binding.project_id,
      name: binding.project_name,
      workflows: [],
    };
    group.workflows.push({ workflow, binding });
    projects.set(group.id, group);
  }
  return {
    projects: [...projects.values()],
    ordinary: workflows.filter((w) => !w.tags.includes("main-entry") && !assigned.has(w.id)),
  };
}

export function ProjectEntries({
  projects,
  canRun,
}: {
  canRun: boolean;
  projects: ReturnType<typeof groupLaunchEntries>["projects"];
}) {
  const t = useTranslations("pages.workflows");
  return (
    <LaunchDisclosure title={t("projectContinuations")}>
      <div className="space-y-3 p-3 sm:p-4">
        {projects.map((project) => (
          <article key={project.id} className="bg-card overflow-hidden rounded-xl border">
            <h3 className="bg-muted/40 border-b px-4 py-2.5 text-sm font-semibold sm:px-5">
              <Link
                href={ROUTES.PROJECT_DETAIL(project.id)}
                className="inline-flex items-center gap-2 hover:underline"
              >
                <FolderOpen aria-hidden className="size-4" />
                {project.name}
                <ArrowRight aria-hidden className="size-3.5" />
              </Link>
            </h3>
            <ul className="divide-y">
              {project.workflows.map(({ workflow: w, binding }) => (
                <li
                  key={w.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5"
                >
                  <span className="font-medium">{w.name}</span>
                  <ContinuationActions workflow={w} binding={binding} canRun={canRun} />
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </LaunchDisclosure>
  );
}

export function LaunchDisclosure({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details aria-label={title} className="group bg-card rounded-xl border">
      <summary className="hover:bg-muted/40 flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown
          aria-hidden
          className="text-muted-foreground size-4 shrink-0 group-open:rotate-180"
        />
      </summary>
      <div className="border-t">{children}</div>
    </details>
  );
}

function LaunchEntry({ workflow, showStages }: { workflow: WorkflowRead; showStages?: boolean }) {
  const t = useTranslations("pages.workflows");
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1">
        <h3 className="font-medium">{workflow.name}</h3>
        {workflow.description && (
          <p className="text-muted-foreground mt-1 text-sm">{workflow.description}</p>
        )}
        {showStages && workflow.tags.includes("game-product-prototype") && (
          <p className="text-muted-foreground text-xs">{t("prototypeStages")}</p>
        )}
      </div>
      <Button asChild variant="outline" size="sm">
        <Link
          href={startHref(workflow)}
          onNavigate={() => {
            if (isChattable(workflow)) {
              useConversationStore.getState().beginChatNavigation(startHref(workflow));
            }
          }}
        >
          {t(isChattable(workflow) ? "launchInChat" : "launchManually")}
        </Link>
      </Button>
    </li>
  );
}

export function OrdinaryEntries({
  workflows,
  embedded = false,
}: {
  workflows: WorkflowRead[];
  embedded?: boolean;
}) {
  return (
    <ul className={embedded ? "divide-y" : "bg-card divide-y rounded-xl border"}>
      {workflows.map((workflow) => (
        <LaunchEntry key={workflow.id} workflow={workflow} />
      ))}
    </ul>
  );
}
