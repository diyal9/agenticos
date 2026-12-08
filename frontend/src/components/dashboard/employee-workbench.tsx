"use client";

import Link from "next/link";
import { ArrowRight, ClipboardCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePermissions } from "@/hooks";
import { useProjectSignoffs } from "@/hooks/use-project-flow";
import { EmployeeWorkflowActivity } from "@/components/workflows/employee-workflow-activity";
import { displayBuildVersion, isDeviceHandoff, signoffHref } from "@/lib/project-flow-items";
import { Perm } from "@/types/permissions";
import { Button } from "@/components/ui";
import styles from "./employee-workbench.module.css";

export function EmployeeWorkbench() {
  const t = useTranslations("workspaceHome");
  const flowCopy = useTranslations("projects.production");
  const { can } = usePermissions();
  const canViewProjects = can(Perm.projectsView);
  const queue = useProjectSignoffs(canViewProjects);
  const [first, ...otherSignoffs] = queue.items;
  const deviceHandoff = first && isDeviceHandoff(first.node, first.item.id);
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
      </header>
      {priority && (
        <div className={styles.priority}>
          <h3 className={styles.groupTitle}>{t("pendingTitle")}</h3>
          <Link href={priority.href} className={styles.task}>
            <span className={styles.priorityIcon}>
              <ClipboardCheck aria-hidden />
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
        <section className="px-5 pb-3">
          {!priority && <h3 className={styles.groupTitle}>{t("pendingTitle")}</h3>}
          {otherSignoffs.map(({ project, node, item }) => (
            <Link
              key={item.id}
              className={styles.row}
              href={signoffHref(project.id, node, item.id)}
            >
              <span className={styles.rowCopy}>
                <strong>{project.name}</strong>
                <small>
                  {flowCopy(`stages.${node.key}`)} · {displayBuildVersion(item.version)}
                </small>
              </span>
              <ArrowRight aria-hidden />
            </Link>
          ))}
          {!priority && (
            <p className={styles.empty}>
              {t(
                queue.isLoading
                  ? "loadingProjects"
                  : queue.error
                    ? "projectReadFailed"
                    : "pendingEmpty",
              )}
            </p>
          )}
          {queue.error && (
            <Button size="sm" variant="ghost" onClick={() => void queue.refetch()}>
              {t("retryProjects")}
            </Button>
          )}
        </section>
      )}
      {can(Perm.workflowsView) && (
        <div className="border-t p-4 sm:p-5">
          <EmployeeWorkflowActivity home />
        </div>
      )}
    </section>
  );
}
