import { apiClient } from "@/lib/api-client";
import type { WorkflowRunRead, WorkflowRunStatus } from "@/lib/workflows/types";

export interface ProjectWorkflowRun {
  id: string;
  workflow_id: string;
  workflow_version_id: string | null;
  root_run_id: string;
  retry_of_run_id: string | null;
  causation_run_id: string | null;
  depth: number;
  status: WorkflowRunStatus;
  triggered_by: string;
  created_at: string;
}

export interface ProjectWorkflow {
  id: string;
  name: string;
  can_start: boolean;
  supports_brief_form: boolean;
  run_ids: string[];
  runs: ProjectWorkflowRun[];
  truncated: boolean;
}

const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/workflow`;

export function getProjectWorkflow(projectId: string): Promise<ProjectWorkflow | null> {
  return apiClient.get<ProjectWorkflow | null>(path(projectId));
}

export function startProjectWorkflow(
  projectId: string,
  input: { brief: string; reference: string },
): Promise<WorkflowRunRead> {
  return apiClient.post<WorkflowRunRead>(path(projectId), input);
}
