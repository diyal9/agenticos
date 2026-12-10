import { apiClient } from "@/lib/api-client";
import type { WorkflowImported } from "./types";

export interface TeamWorkflowTemplate {
  id: string;
  name: string;
  description: string | null;
  source_workflow_id: string;
  current_version: number;
  archived: boolean;
  can_edit: boolean;
  versions: {
    version: number;
    source_version_id: string;
    note: string | null;
    created_at: string | null;
  }[];
}

export interface TeamWorkflowTemplateCreate {
  workflow_id: string;
  name: string;
  description?: string | null;
  note?: string | null;
}

const ROOT = "/workflow-templates";

export function listTeamWorkflowTemplates(includeArchived: boolean) {
  return apiClient.get<{ items: TeamWorkflowTemplate[]; total: number }>(ROOT, {
    params: { include_archived: String(includeArchived) },
  });
}

export function saveTeamWorkflowTemplate(data: TeamWorkflowTemplateCreate) {
  return apiClient.post<TeamWorkflowTemplate>(ROOT, data);
}

export function updateTeamWorkflowTemplateVersion(id: string, expectedVersion: number) {
  return apiClient.post<TeamWorkflowTemplate>(`${ROOT}/${id}/versions`, {
    expected_version: expectedVersion,
  });
}

export function archiveTeamWorkflowTemplate(id: string, archived: boolean) {
  return apiClient.patch<TeamWorkflowTemplate>(`${ROOT}/${id}`, { archived });
}

export function instantiateTeamWorkflowTemplate(id: string, version: number, name: string) {
  return apiClient.post<WorkflowImported>(`${ROOT}/${id}/instantiate`, { version, name });
}
