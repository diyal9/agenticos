import { apiClient } from "@/lib/api-client";

export interface PromptSnapshot {
  id: string;
  name: string;
  version: number;
  text: string;
  sha256: string;
}

export function resolveWorkflowPrompt(
  workflowId: string,
  nodeId: string,
  input: { name: string; version: number; variables: Record<string, string> },
): Promise<PromptSnapshot> {
  return apiClient.post<PromptSnapshot>(
    `/workflows/${workflowId}/steps/${nodeId}/langfuse-prompt/resolve`,
    input,
  );
}
