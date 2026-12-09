import { useMutation } from "@tanstack/react-query";
import { resolveWorkflowPrompt } from "@/lib/workflows/langfuse-api";

export function useLangfusePrompt(workflowId: string, nodeId: string) {
  return useMutation({
    mutationFn: (input: { name: string; version: number; variables: Record<string, string> }) =>
      resolveWorkflowPrompt(workflowId, nodeId, input),
  });
}
