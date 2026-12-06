"use client";

import { Workflow } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useProjectFlow } from "@/hooks/use-project-flow";
import { LiveProductionWorkbench } from "./live-production-workbench";
import type { Project } from "@/types/projects";
import styles from "./production-workspace.module.css";
import { cn } from "@/lib/utils";

const STAGES = ["idea", "brief", "style", "prototype", "review", "production", "device"] as const;

export function ProductionWorkbench({ project }: { project: Project }) {
  const t = useTranslations("projects.production");
  const flow = useProjectFlow(project.id);
  if (flow.isLoading) return <p className="text-muted-foreground p-6 text-sm">{t("loading")}</p>;
  if (flow.isError)
    return (
      <div className="p-6">
        <p className="text-destructive text-sm">{t("loadFailed")}</p>
        <Button className="mt-3" variant="outline" onClick={() => void flow.refetch()}>
          {t("retry")}
        </Button>
      </div>
    );
  if (flow.data)
    return <LiveProductionWorkbench project={project} flow={flow.data} actions={flow} />;
  return (
    <div className={styles.workspace}>
      <section className={cn(styles.panel, styles.setup)} aria-label={t("workspaceTitle")}>
        <div className={styles.setupLead}>
          <Workflow aria-hidden />
          <h2>{t("enableTitle")}</h2>
          <p>{t(project.can_edit ? "enableHint" : "enableViewerHint")}</p>
          {project.can_edit && (
            <Button disabled={flow.initialize.isPending} onClick={() => flow.initialize.mutate()}>
              {t("enable")}
            </Button>
          )}
        </div>
        <div className={styles.setupSteps}>
          <h3>{t("flow")}</h3>
          <ol>
            {STAGES.map((stage) => (
              <li key={stage}>{t(`stages.${stage}`)}</li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}
