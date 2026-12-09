"use client";

import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { useUrlState } from "@/hooks/use-url-state";
import type { Project } from "@/types/projects";
import { ProjectWorkflowWorkspace } from "./project-workflow-workspace";
import { ProjectWorkflowRuns } from "./project-workflow-runs";
import { ProjectWorkflowHistory } from "./project-workflow-history";

/** The project's execution and its history share one navigation destination. */
export function ProjectWorkflowPanel({
  project,
  initialView = "current",
}: {
  project: Project;
  initialView?: "current" | "history";
}) {
  const t = useTranslations("projects.workspaceV2");
  const [viewParam, setView] = useUrlState("workflowView");
  const [linkedRun] = useUrlState("workflowRun");
  const view = viewParam === "history" || viewParam === "current" ? viewParam : initialView;
  return (
    <Tabs value={view} onValueChange={setView} className="flex min-h-0 flex-1 flex-col gap-3">
      <TabsList aria-label={t("workflows")}>
        <TabsTrigger value="current">{t("currentExecution")}</TabsTrigger>
        <TabsTrigger value="history">{t("history")}</TabsTrigger>
      </TabsList>
      <TabsContent value="current" className="flex min-h-0 flex-1 flex-col overflow-auto">
        {project.can_use ? (
          <ProjectWorkflowWorkspace key={linkedRun} project={project} linkedRunId={linkedRun} />
        ) : (
          <ProjectWorkflowRuns project={project} />
        )}
      </TabsContent>
      <TabsContent value="history" className="min-h-0 flex-1 overflow-auto">
        <ProjectWorkflowHistory project={project} />
      </TabsContent>
    </Tabs>
  );
}
