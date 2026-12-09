import { ROUTES } from "@/lib/constants";
import type { ProjectWorkflowRun } from "@/lib/project-workflow-api";
import { isRunTerminal } from "@/lib/workflows/types";

export function currentProjectStage(runs: ProjectWorkflowRun[]) {
  return runs
    .filter((run) => !isRunTerminal(run.status))
    .sort(
      (left, right) =>
        Number(right.status === "waiting_approval") - Number(left.status === "waiting_approval") ||
        right.depth - left.depth ||
        right.created_at.localeCompare(left.created_at),
    )[0];
}

export function projectWorkflowHref(projectId: string, runId?: string) {
  const params = new URLSearchParams({ tab: "workflow", workflowView: "current" });
  if (runId) params.set("workflowRun", runId);
  return `${ROUTES.PROJECT_DETAIL(projectId)}?${params}`;
}
