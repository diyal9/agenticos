import { apiClient } from "@/lib/api-client";
import type { DurableTask, TaskBoard, TaskStatus } from "@/lib/tasks-api";
import type { WorkflowRunRead, WorkflowRunStatus } from "@/lib/workflows/types";
export interface ProjectTaskPage {
  board: TaskBoard | null;
  can_create: boolean;
  items: DurableTask[];
  has_more: boolean;
}
export interface TaskConversation {
  id: string;
  title: string | null;
}
export interface TaskWorkflowRun {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: WorkflowRunStatus;
  workflow_version_id: string | null;
  created_at: string;
}
export interface ProjectTaskWorkspace {
  task: DurableTask;
  project_id: string;
  working_conversation: TaskConversation | null;
  source_conversation: TaskConversation | null;
  runs: TaskWorkflowRun[];
  can_edit: boolean;
  can_run: boolean;
}
export interface ProjectTaskCreate {
  title: string;
  description: string;
  external_id?: string;
  source_conversation_id?: string;
}
export interface TaskWorkflowStart {
  workflow_id: string;
  input: Record<string, unknown>;
  expected_revision: number;
  client_request_id: string;
}
export interface ProjectTaskFilters {
  q?: string;
  status?: TaskStatus;
}
export const getProjectTaskBoard = (
  id: string,
  skip = 0,
  signal?: AbortSignal,
  filters?: ProjectTaskFilters,
) => {
  const search = filters?.q?.trim();
  return apiClient.get<ProjectTaskPage>("/projects/" + encodeURIComponent(id) + "/task-board", {
    signal,
    params: {
      skip: String(skip),
      limit: "50",
      ...(search ? { q: search } : {}),
      ...(filters?.status ? { status: filters.status } : {}),
    },
  });
};
export const createProjectTask = (id: string, data: ProjectTaskCreate) =>
  apiClient.post<DurableTask>("/projects/" + encodeURIComponent(id) + "/task-board/tasks", data);
export const getProjectTaskWorkspace = (id: string, signal?: AbortSignal) =>
  apiClient.get<ProjectTaskWorkspace>("/tasks/" + encodeURIComponent(id) + "/workspace", {
    signal,
  });
export const ensureTaskWorkingConversation = (id: string) =>
  apiClient.post<TaskConversation>(
    "/tasks/" + encodeURIComponent(id) + "/working-conversation",
    {},
  );
export const startTaskWorkflow = (id: string, data: TaskWorkflowStart) =>
  apiClient.post<WorkflowRunRead & { task_id: string }>(
    "/tasks/" + encodeURIComponent(id) + "/workflow-runs",
    data,
  );
