"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getProjectWorkflow, startProjectWorkflow } from "@/lib/project-workflow-api";
import { qk } from "@/lib/query-keys";

export function useProjectWorkflow(projectId: string) {
  const client = useQueryClient();
  const queryKey = qk.projects.workflow(projectId);
  const query = useQuery({
    queryKey,
    queryFn: () => getProjectWorkflow(projectId),
    refetchInterval: 2000,
  });
  const start = useMutation({
    mutationFn: (input: { brief: string; reference: string }) =>
      startProjectWorkflow(projectId, input),
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  return { ...query, start };
}
