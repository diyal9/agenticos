"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { Project } from "@/types/projects";
import { ProjectNativeRuns } from "./project-native-runs";
import { ProjectWorkflowRuns } from "./project-workflow-runs";

/** Historical native executions and existing application tasks keep their original identities. */
export function ProjectWorkflowHistory({ project }: { project: Project }) {
  const t = useTranslations("projects.nativeRuns");
  const [submissionsOpen, setSubmissionsOpen] = useState(false);
  return (
    <div className="space-y-6">
      <ProjectNativeRuns key={project.id} projectId={project.id} view="history" />
      <details
        onToggle={(event) => setSubmissionsOpen(event.currentTarget.open)}
        className="rounded-xl border p-4"
      >
        <summary className="cursor-pointer font-medium">{t("appSubmissions")}</summary>
        {submissionsOpen && (
          <div className="pt-4">
            <ProjectWorkflowRuns project={project} includeNative={false} />
          </div>
        )}
      </details>
    </div>
  );
}
