"use client";

import Link from "next/link";
import {
  ArrowRight,
  ClipboardCheck,
  FolderKanban,
  MessageSquarePlus,
  Workflow,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { usePermissions } from "@/hooks";
import { useRecentProjectFlows } from "@/hooks/use-project-flow";
import { useProjects } from "@/hooks/use-projects";
import { nextMilestone, pendingSignoffs, statusFor } from "@/lib/project-flow-items";
import { ROUTES } from "@/lib/constants";
import { useAuthStore } from "@/stores";
import { Perm } from "@/types/permissions";
import { Button } from "@/components/ui";
import styles from "./employee-workbench.module.css";

function milestoneHref(projectId: string, node: string, version?: string) {
  const params = new URLSearchParams({ tab: "production", node });
  if (version) params.set("version", version);
  return `${ROUTES.PROJECT_DETAIL(projectId)}?${params}`;
}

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
          (entry) => ({ project, ...entry }),
        )
      : [],
  );
  const projectsWithProgress = recent.map((project, index) => {
    const nodes = flows[index]?.data?.nodes ?? [];
    const node = nextMilestone(nodes);
    return { project, node, status: node ? statusFor(node, nodes) : null };
  });
  const pendingFlows = flows.some((flow) => flow.isPending);
  const failedFlows = flows.filter((flow) => flow.isError);
  const [first, ...otherSignoffs] = pending;
  const next = projectsWithProgress.find(
    ({ status }) => status === "attention" || status === "returned",
  );
  const priority = first
    ? {
        title: first.project.name,
        detail: t("priorityVersion", {
          item: flowCopy(first.item.legacy_whole_node ? "legacyItem" : `items.${first.item.kind}`),
          version: first.item.version,
        }),
        stage: first.node.key,
        href: milestoneHref(first.project.id, first.node.key, first.item.id),
        label: t("reviewPriority"),
      }
    : next?.node
      ? {
          title: next.project.name,
          detail: flowCopy(`status.${next.status}`),
          stage: next.node.key,
          href: milestoneHref(next.project.id, next.node.key),
          label: t("resumeWorkflow"),
        }
      : null;

  return (
    <section id="project-workbench" className={styles.home} aria-label={t("employeeTitle")}>
      <header className={styles.header}>
        <div>
          <h2 className={styles.title}>{t("employeeTitle")}</h2>
          <p className={styles.intro}>{t("employeeIntro")}</p>
        </div>
        <div className={styles.shortcuts}>
          {canViewProjects && (
            <Button asChild variant="ghost" size="sm">
              <Link href={ROUTES.PROJECTS}>
                <FolderKanban aria-hidden />
                {t("viewProjects")}
              </Link>
            </Button>
          )}
          {can(Perm.workflowsView) && (
            <Button asChild variant="ghost" size="sm">
              <Link href={ROUTES.WORKFLOWS}>
                <Workflow aria-hidden />
                {t("openWorkflows")}
              </Link>
            </Button>
          )}
          {can(Perm.agentsRun) && (
            <Button asChild variant="ghost" size="sm">
              <Link href={`${ROUTES.CHAT}?new=workspace`}>
                <MessageSquarePlus aria-hidden />
                {t("newChat")}
              </Link>
            </Button>
          )}
        </div>
      </header>
      {priority && (
        <div className={styles.priority}>
          <span className={styles.priorityIcon}>
            {first ? <ClipboardCheck aria-hidden /> : <Workflow aria-hidden />}
          </span>
          <div className={styles.priorityText}>
            <p className={styles.kicker}>{t(first ? "pendingTitle" : "continueTitle")}</p>
            <p className={styles.priorityTitle}>{priority.title}</p>
            <p className={styles.priorityDetail}>
              {flowCopy(`stages.${priority.stage}`)} · {priority.detail}
            </p>
          </div>
          <Link href={priority.href} className={styles.priorityAction}>
            {priority.label}
            <ArrowRight aria-hidden />
          </Link>
        </div>
      )}
      {canViewProjects && (
        <div className={styles.inbox}>
          {(!first || otherSignoffs.length > 0) && (
            <section className={styles.queue}>
              <h3>{t(first ? "remainingSignoffs" : "pendingTitle")}</h3>
              {otherSignoffs.slice(0, 3).map(({ project, node, item }) => (
                <Link
                  key={item.id}
                  className={styles.row}
                  href={milestoneHref(project.id, node.key, item.id)}
                >
                  <span className={styles.rowCopy}>
                    <strong>{project.name}</strong>
                    <small>
                      {flowCopy(item.legacy_whole_node ? "legacyItem" : `items.${item.kind}`)} ·{" "}
                      {t("pendingVersion", { version: item.version })}
                    </small>
                  </span>
                  <ArrowRight aria-hidden />
                </Link>
              ))}
              {!first && (
                <p className={styles.empty} aria-live="polite">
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
          )}
          <section className={styles.queue}>
            <h3>{t("recentProjects")}</h3>
            {projectsWithProgress.map(({ project, node, status }) => (
              <Link
                key={project.id}
                className={styles.row}
                href={
                  node ? milestoneHref(project.id, node.key) : ROUTES.PROJECT_DETAIL(project.id)
                }
              >
                <span className={styles.rowCopy}>
                  <strong>{project.name}</strong>
                  {node && (
                    <small>
                      {flowCopy(`stages.${node.key}`)} · {flowCopy(`status.${status}`)}
                    </small>
                  )}
                </span>
                <ArrowRight aria-hidden />
              </Link>
            ))}
            {!recent.length && (
              <p className={styles.empty}>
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
    </section>
  );
}
