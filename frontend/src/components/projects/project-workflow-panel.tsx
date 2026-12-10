"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { useUrlState } from "@/hooks/use-url-state";
import type { Project } from "@/types/projects";
import { ProjectWorkflowWorkspace } from "./project-workflow-workspace";
import { ProjectWorkflowRuns } from "./project-workflow-runs";
import { ProjectWorkflowHistory } from "./project-workflow-history";
import { ProjectNativeRuns } from "./project-native-runs";

/** The project's execution and its history share one navigation destination. */
export function ProjectWorkflowPanel({
  project,
  initialView = "current",
}: {
  project: Project;
  initialView?: "current" | "history";
}) {
  const t = useTranslations("projects.workspaceV2");
  const tasks = useTranslations("projects.nativeRuns");
  const [mainOpen, setMainOpen] = useState(false);
  const [viewParam, setView] = useUrlState("workflowView");
  const view = viewParam === "history" || viewParam === "current" ? viewParam : initialView;
  return (
    <Tabs value={view} onValueChange={setView} className="flex min-h-0 flex-1 flex-col gap-3">
      <TabsList aria-label={t("workflows")}>
        <TabsTrigger value="current">{t("currentExecution")}</TabsTrigger>
        <TabsTrigger value="history">{t("history")}</TabsTrigger>
      </TabsList>
      <TabsContent value="current" className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
        <ProjectNativeRuns key={project.id} projectId={project.id} view="current" />
        {project.can_use ? (
          <section className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground text-sm">{tasks("mainFlowHint")}</p>
              <Button
                variant="outline"
                aria-expanded={mainOpen}
                onClick={() => setMainOpen(!mainOpen)}
              >
                {tasks("mainFlow")}
              </Button>
            </div>
            {mainOpen && <ProjectWorkflowWorkspace project={project} />}
          </section>
        ) : (
          <ProjectWorkflowRuns project={project} includeNative={false} />
        )}
      </TabsContent>
      <TabsContent value="history" className="min-h-0 flex-1 overflow-auto">
        <ProjectWorkflowHistory project={project} />
      </TabsContent>
    </Tabs>
  );
}
