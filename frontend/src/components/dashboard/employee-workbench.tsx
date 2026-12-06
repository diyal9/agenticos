"use client";

import Link from "next/link";
import { ArrowRight, FolderKanban, MessageSquarePlus, Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePermissions } from "@/hooks";
import { useRecentProjectFlows } from "@/hooks/use-project-flow";
import { useProjects } from "@/hooks/use-projects";
import { nextMilestone, pendingSignoffs, statusFor } from "@/lib/project-flow-items";
import { ROUTES } from "@/lib/constants";
import { useAuthStore } from "@/stores";
import { Perm } from "@/types/permissions";
import { Button } from "@/components/ui";

export function EmployeeWorkbench() {
  const t = useTranslations("workspaceHome");
  const flowCopy = useTranslations("projects.production");
  const { can } = usePermissions();
  const canViewProjects = can(Perm.projectsView);
  const userId = useAuthStore((state) => state.user?.id);
  const { projects, isLoading, error, refetch } = useProjects({
    enabled: canViewProjects,
    limit: 6,
  });
  const recent = canViewProjects ? projects.filter((project) => project.can_use) : [];
  const flows = useRecentProjectFlows(recent.map((project) => project.id));
  const pending = recent.flatMap((project, index) =>
    project.can_edit
      ? pendingSignoffs(flows[index]?.data?.nodes ?? [], userId, project.owner_user_id).map(
          (entry) => ({
            project,
            ...entry,
          }),
        )
      : [],
  );
  const pendingFlows = flows.some((flow) => flow.isPending);
  const failedFlows = flows.filter((flow) => flow.isError);
  const next = recent.flatMap((project, index) => {
    const nodes = flows[index]?.data?.nodes ?? [];
    const node = nextMilestone(nodes);
    return node && !["blocked", "accepted"].includes(statusFor(node, nodes))
      ? [{ project, node }]
      : [];
  })[0];
  const primary = next
    ? {
        href: `${ROUTES.PROJECT_DETAIL(next.project.id)}?tab=production&node=${next.node.key}`,
        label: t("resumeWorkflow"),
      }
    : can(Perm.workflowsView)
      ? { href: ROUTES.WORKFLOWS, label: t("openWorkflows") }
      : null;

  return (
    <section
      className="bg-card space-y-5 rounded-2xl border p-4 sm:p-6"
      aria-label={t("employeeTitle")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{t("employeeTitle")}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("employeeIntro")}</p>
        </div>
        {primary && (
          <Button asChild>
            <Link href={primary.href}>
              <Workflow aria-hidden />
              {primary.label}
              <ArrowRight aria-hidden />
            </Link>
          </Button>
        )}
      </div>
      {canViewProjects && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section className="bg-muted/30 min-w-0 space-y-2 rounded-xl border p-3">
            <h3 className="text-sm font-semibold">{t("pendingTitle")}</h3>
            {pending.slice(0, 4).map(({ project, node, item }) => (
              <Link
                key={item.id}
                className="hover:bg-muted block rounded-md p-2 text-sm"
                href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=production&node=${node.key}&version=${item.id}`}
              >
                <span className="block font-medium">
                  {project.name} · {flowCopy(`stages.${node.key}`)}
                </span>
                <span className="text-muted-foreground">
                  {flowCopy(item.legacy_whole_node ? "legacyItem" : `items.${item.kind}`)} ·{" "}
                  {t("pendingVersion", { version: item.version })}
                </span>
              </Link>
            ))}
            {!pending.length && (
              <p className="text-muted-foreground text-sm" aria-live="polite">
                {t(
                  isLoading || pendingFlows
                    ? "loadingProjects"
                    : error || failedFlows.length
                      ? "projectReadFailed"
                      : "pendingEmpty",
                )}
              </p>
            )}
          </section>
          <section className="min-w-0 space-y-2 rounded-xl border p-3">
            <h3 className="text-sm font-semibold">{t("continueTitle")}</h3>
            {recent.map((project, index) => {
              const flow = flows[index]?.data;
              const node = nextMilestone(flow?.nodes ?? []);
              return (
                <Link
                  key={project.id}
                  className="hover:bg-muted flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm"
                  href={`${ROUTES.PROJECT_DETAIL(project.id)}${flow ? "?tab=production" : ""}`}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{project.name}</span>
                    {node && flow && (
                      <span className="text-muted-foreground">
                        {flowCopy(`stages.${node.key}`)} ·{" "}
                        {flowCopy(`status.${statusFor(node, flow.nodes)}`)}
                      </span>
                    )}
                  </span>
                  <ArrowRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
                </Link>
              );
            })}
            {!recent.length && (
              <p className="text-muted-foreground text-sm">
                {t(isLoading ? "loadingProjects" : error ? "projectReadFailed" : "projectsEmpty")}
              </p>
            )}
            {(error || failedFlows.length > 0) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void refetch();
                  for (const flow of failedFlows) void flow.refetch();
                }}
              >
                {t("retryProjects")}
              </Button>
            )}
          </section>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canViewProjects && (
          <Button variant="outline" asChild>
            <Link href={ROUTES.PROJECTS}>
              <FolderKanban aria-hidden />
              {t("viewProjects")}
            </Link>
          </Button>
        )}
        {can(Perm.workflowsView) && primary?.href !== ROUTES.WORKFLOWS && (
          <Button variant="outline" asChild>
            <Link href={ROUTES.WORKFLOWS}>
              <Workflow aria-hidden />
              {t("openWorkflows")}
            </Link>
          </Button>
        )}
        {can(Perm.agentsRun) && (
          <Button variant={primary ? "ghost" : "default"} asChild>
            <Link href={`${ROUTES.CHAT}?new=workspace`}>
              <MessageSquarePlus aria-hidden />
              {t("newChat")}
            </Link>
          </Button>
        )}
      </div>
    </section>
  );
}
