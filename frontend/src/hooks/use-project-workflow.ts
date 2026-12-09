"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getProjectWorkflow, startProjectWorkflow } from "@/lib/project-workflow-api";
import { qk } from "@/lib/query-keys";
import { refreshRunLists } from "./use-workflow-runs";

export function useProjectWorkflow(
  projectId: string,
  { enabled = true, watch = true }: { enabled?: boolean; watch?: boolean } = {},
) {
  const client = useQueryClient();
  const queryKey = qk.projects.workflow(projectId);
  const query = useQuery({
    queryKey,
    queryFn: () => getProjectWorkflow(projectId),
    enabled,
    refetchInterval: watch ? 2000 : false,
  });
  const start = useMutation({
    mutationFn: (input: { brief: string; reference: string }) =>
      startProjectWorkflow(projectId, input),
    onSuccess: (run) => refreshRunLists(client, run.workflow_id, projectId),
  });
  return { ...query, start };
}
