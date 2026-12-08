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
import { useProjectSignoffs, useRecentProjectFlows } from "@/hooks/use-project-flow";
import { useProjects } from "@/hooks/use-projects";
import {
  displayBuildVersion,
  milestoneHref,
  milestoneStatusKey,
  nextMilestone,
  isDeviceHandoff,
  signoffHref,
  statusFor,
} from "@/lib/project-flow-items";
import { ROUTES } from "@/lib/constants";
import { Perm } from "@/types/permissions";
import { Button } from "@/components/ui";
import styles from "./employee-workbench.module.css";

export function EmployeeWorkbench() {
  const t = useTranslations("workspaceHome");
  const flowCopy = useTranslations("projects.production");
  const { can } = usePermissions();
  const canViewProjects = can(Perm.projectsView);
  const queue = useProjectSignoffs(canViewProjects);
  const { projects, isLoading, error, refetch } = useProjects({
    enabled: canViewProjects,
    limit: 6,
  });
  const recent = canViewProjects ? projects.filter((project) => project.can_use) : [];
  const flows = useRecentProjectFlows(recent.map((project) => project.id));
  const projectsWithProgress = recent.map((project, index) => {
    const nodes = flows[index]?.data?.nodes ?? [];
    const node = nextMilestone(nodes);
    const status = node ? statusFor(node, nodes) : undefined;
    return {
      project,
      node,
      status,
      statusKey: node ? milestoneStatusKey(node, nodes, status) : null,
    };
  });
  const pendingFlows = flows.some((flow) => flow.isPending);
  const failedFlows = flows.filter((flow) => flow.isError);
  const [first, ...otherSignoffs] = queue.items;
  const deviceHandoff = first && isDeviceHandoff(first.node, first.item.id);
  const next = projectsWithProgress.find(
    ({ status }) => status === "attention" || status === "returned",
  );
  const priority = first
    ? {
        title: first.project.name,
        detail: deviceHandoff
          ? flowCopy("deviceBuildVersion", { version: displayBuildVersion(first.item.version) })
          : t("priorityVersion", {
              item: flowCopy(
                first.item.legacy_whole_node ? "legacyItem" : `items.${first.item.kind}`,
              ),
              version: first.item.version,
            }),
        stage: first.node.key,
        href: signoffHref(first.project.id, first.node, first.item.id),
        label: deviceHandoff ? flowCopy("takeDeviceTesting") : t("reviewPriority"),
      }
    : next?.node && next.statusKey
      ? {
          title: next.project.name,
          detail: flowCopy(next.statusKey),
          stage: next.node.key,
          href: milestoneHref(next.project.id, next.node.key),
          label: t("resumeWorkflow"),
        }
      : null;

  return (
    <section
      id="project-workbench"
      className={styles.home}
      aria-labelledby="employee-workbench-title"
      aria-describedby="employee-workbench-description"
    >
      <header className={styles.header}>
        <div>
          <h2 id="employee-workbench-title" className={styles.title}>
            {t("employeeTitle")}
          </h2>
          <p id="employee-workbench-description" className="sr-only">
            {t("employeeIntro")}
          </p>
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
          <h3 className={styles.groupTitle}>{t(first ? "pendingTitle" : "continueTitle")}</h3>
          <Link href={priority.href} className={styles.task}>
            <span className={styles.priorityIcon}>
              {first ? <ClipboardCheck aria-hidden /> : <Workflow aria-hidden />}
            </span>
            <span className={styles.rowCopy}>
              <strong>{priority.label}</strong>
              <small>
                {priority.title} · {flowCopy(`stages.${priority.stage}`)} · {priority.detail}
              </small>
            </span>
            <ArrowRight aria-hidden className="text-muted-foreground ms-auto size-4 shrink-0" />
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
                  href={signoffHref(project.id, node, item.id)}
                >
                  <span className={styles.rowCopy}>
                    <strong>{project.name}</strong>
                    <small>
                      {isDeviceHandoff(node, item.id)
                        ? `${flowCopy("takeDeviceTesting")} · ${displayBuildVersion(item.version)}`
                        : t("priorityVersion", {
                            item: flowCopy(
                              item.legacy_whole_node ? "legacyItem" : `items.${item.kind}`,
                            ),
                            version: item.version,
                          })}
                    </small>
                  </span>
                  <ArrowRight aria-hidden />
                </Link>
              ))}
              {!first && (
                <p className={styles.empty} aria-live="polite">
                  {t(
                    isLoading || pendingFlows || queue.isLoading
                      ? "loadingProjects"
                      : error || failedFlows.length || queue.error
                        ? "projectReadFailed"
                        : "pendingEmpty",
                  )}
                </p>
              )}
            </section>
          )}
          <section className={styles.queue}>
            <h3>{t("recentProjects")}</h3>
            {projectsWithProgress.map(({ project, node, statusKey }) => (
              <Link
                key={project.id}
                className={styles.row}
                href={
                  node ? milestoneHref(project.id, node.key) : ROUTES.PROJECT_DETAIL(project.id)
                }
              >
                <span className={styles.rowCopy}>
                  <strong>{project.name}</strong>
                  {node && statusKey && (
                    <small>
                      {flowCopy(`stages.${node.key}`)} · {flowCopy(statusKey)}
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
            {(error || failedFlows.length > 0 || queue.error) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void refetch();
                  void queue.refetch();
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
