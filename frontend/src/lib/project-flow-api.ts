import { apiClient } from "@/lib/api-client";
import type { WorkflowRunRead } from "@/lib/workflows/types";

export interface ReviewDecision {
  id: string;
  dimension: "gameplay" | "art" | "performance" | "overall";
  verdict: "accepted" | "returned";
  note: string;
  reviewer_user_id: string;
  reviewer_name?: string | null;
  created_at: string;
}

export interface DeliverableVersion {
  summary: string | null;
  source_message_id: string | null;
  source?: string;
  legacy_whole_node: boolean;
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
  required_outputs: string[];
  conversation_id: string | null;
  owner_user_id?: string | null;
  owner_name?: string | null;
  pending_build?: {
    execution_id: string;
    version: string;
    build_sha256: string;
    created_at: string;
  } | null;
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

export interface WorkflowProjectBinding {
  workflow_id: string;
  workflow_name: string;
  project_id: string;
  project_name: string;
}

export interface DeliverableCreate {
  summary?: string | null;
  source_message_id?: string | null;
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
const executionsPath = (projectId: string, node: string) =>
  `${path(projectId)}/nodes/${node}/executions`;

export interface ExecutionStart {
  objective: string;
  input_versions: Record<string, string>;
}

export interface BuildSignoff {
  build_sha256: string;
  expected_node_revision: number;
}

export interface ExecutionView extends ExecutionStart {
  id: string;
  external_id: string;
  url: string | null;
  status: string;
  checked_at: string | null;
  prototype_sha256?: string | null;
  attention?: { step_id: string; kind: "approval" | "clarification" | "resume" }[];
  build_receipt: {
    target: "web";
    prototype_sha256: string;
    build_sha256: string;
  } | null;
  steps: { id: string; title: string; status: string; dependencies: string[] }[];
}

export const projectFlowApi = {
  async historyRunIds(conversationId: string) {
    const page = await apiClient.get<{
      items: { parts?: { type: string; run_id?: string | null }[] | null }[];
    }>(`/conversations/${encodeURIComponent(conversationId)}/messages?latest=true&limit=2`);
    return page.items.flatMap((message) =>
      (message.parts ?? []).flatMap((part) =>
        part.type === "workflow_run" && part.run_id ? [part.run_id] : [],
      ),
    );
  },
  workflowBindings: () =>
    apiClient.get<WorkflowProjectBinding[]>("/projects/flow/workflow-bindings"),
  milestoneWorkflow: (projectId: string, node: string) =>
    apiClient.get<{ id: string; name: string; run_ids: string[]; can_start: boolean } | null>(
      `${path(projectId)}/nodes/${node}/workflow`,
    ),
  startMilestoneWorkflow: (projectId: string, node: string, brief: string, reference: string) =>
    apiClient.post<WorkflowRunRead>(`${path(projectId)}/nodes/${node}/workflow`, {
      brief,
      reference,
    }),
  executions: (projectId: string, node: string) =>
    apiClient.get<{ enabled: boolean; runs: ExecutionView[] }>(executionsPath(projectId, node)),
  startExecution: (projectId: string, node: string, data: ExecutionStart) =>
    apiClient.post<ExecutionView>(executionsPath(projectId, node), data),
  signoffBuild: (projectId: string, executionId: string, data: BuildSignoff) =>
    apiClient.post<ProjectFlow>(
      `${executionsPath(projectId, "production")}/${encodeURIComponent(executionId)}/sign-off`,
      data,
    ),
  get: (projectId: string) => apiClient.get<ProjectFlow | null>(path(projectId)),
  openDiscussion: (projectId: string, nodeKey: string, title: string) =>
    apiClient.post<ProjectFlow>(`${path(projectId)}/nodes/${nodeKey}/discussion`, { title }),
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
