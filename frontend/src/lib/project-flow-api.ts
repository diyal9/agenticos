import { apiClient } from "@/lib/api-client";

export interface ReviewDecision {
  id: string;
  dimension: "gameplay" | "art" | "performance" | "overall";
  verdict: "accepted" | "returned";
  note: string;
  reviewer_user_id: string;
  created_at: string;
}

export interface DeliverableVersion {
  id: string;
  kind: string;
  version: string;
  reference_url: string | null;
  external_task_id: string | null;
  input_versions: Record<string, string>;
  created_at: string;
  decisions: ReviewDecision[];
}

export interface FlowNode {
  id: string;
  key: string;
  required_inputs: string[];
  revision: number;
  deliverables: DeliverableVersion[];
}

export interface ProjectFlow {
  id: string;
  project_id: string;
  template_key: string;
  template_version: number;
  nodes: FlowNode[];
}

export interface DeliverableCreate {
  kind: string;
  version: string;
  reference_url: string | null;
  external_task_id: string | null;
  input_versions: Record<string, string>;
  expected_node_revision: number;
}

export interface DecisionCreate {
  dimension: ReviewDecision["dimension"];
  verdict: ReviewDecision["verdict"];
  note: string;
  expected_node_revision: number;
}

const path = (projectId: string) => `/projects/${projectId}/flow`;

export const projectFlowApi = {
  get: (projectId: string) => apiClient.get<ProjectFlow | null>(path(projectId)),
  initialize: (projectId: string) =>
    apiClient.post<ProjectFlow>(path(projectId), { template_key: "mobile-game" }),
  addDeliverable: (projectId: string, nodeKey: string, data: DeliverableCreate) =>
    apiClient.post<ProjectFlow>(`${path(projectId)}/nodes/${nodeKey}/deliverables`, data),
  decide: (projectId: string, nodeKey: string, deliverableId: string, data: DecisionCreate) =>
    apiClient.post<ProjectFlow>(
      `${path(projectId)}/nodes/${nodeKey}/deliverables/${deliverableId}/decisions`,
      data,
    ),
};
