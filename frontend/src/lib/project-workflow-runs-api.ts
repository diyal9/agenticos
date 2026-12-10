import { apiClient } from "@/lib/api-client";
import type { WorkflowRunStatus } from "@/lib/workflows/types";

export type ProjectRunView = "current" | "history";

/** A formal execution, retaining the native identifiers shared by chat and projects. */
export interface ProjectNativeRun {
  id: string;
  workflow_id: string;
  workflow_name: string;
  workflow_version_id: string | null;
  root_run_id: string;
  retry_of_run_id: string | null;
  status: WorkflowRunStatus;
  mode: "real";
  depth: number;
  triggered_by: string;
  source_conversation_id: string | null;
  source_message_id: string | null;
  can_open_conversation: boolean;
  pending_action: "approval" | "input" | null;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
  children: ProjectNativeRun[];
}

export interface ProjectNativeRunList {
  items: ProjectNativeRun[];
  total: number;
}

export function listProjectWorkflowRuns(projectId: string, view: ProjectRunView, page: number) {
  return apiClient.get<ProjectNativeRunList>(
    `/projects/${encodeURIComponent(projectId)}/workflow-runs`,
    {
      params: { view, skip: String(page * 20), limit: "20" },
    },
  );
}
