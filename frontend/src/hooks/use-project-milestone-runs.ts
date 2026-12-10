"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { useProjectFlowDetails } from "@/hooks/use-project-flow";
import { projectFlowApi } from "@/lib/project-flow-api";
import { qk } from "@/lib/query-keys";
import { getWorkflowRun } from "@/lib/workflows/runs-api";
import { isRunTerminal } from "@/lib/workflows/types";

/** Read the deployed production binding, then authorize each run independently. */
export function useProjectMilestoneRuns(projectId: string, enabled: boolean) {
  const flow = useProjectFlowDetails(projectId, enabled);
  const binding = useQuery({
    queryKey: qk.projects.milestoneWorkflow(projectId, "production"),
    queryFn: () => projectFlowApi.milestoneWorkflow(projectId, "production"),
    enabled: enabled && Boolean(flow.data?.nodes.some((node) => node.key === "production")),
    retry: false,
    refetchInterval: 10000,
  });
  const readable = enabled && !flow.error && !binding.error;
  const ids = [...new Set(readable ? (binding.data?.run_ids ?? []) : [])];
  const queries = useQueries({
    queries: ids.slice(0, 20).map((id) => ({
      queryKey: qk.workflows.run(id),
      queryFn: () => getWorkflowRun(id),
      enabled,
      retry: false,
      refetchInterval: 10000,
    })),
  });
  const runs = queries
    .flatMap(({ data, error }) =>
      readable && !error && data && data.workflow_id === binding.data?.id ? [data] : [],
    )
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  return {
    runs,
    active: runs.filter((run) => !isRunTerminal(run.status)),
    workflow: readable ? binding.data : null,
    truncated: ids.length > 20,
    isLoading:
      enabled && (flow.isLoading || binding.isLoading || queries.some((query) => query.isLoading)),
    error: enabled
      ? (flow.error ?? binding.error ?? queries.find((query) => query.error)?.error)
      : null,
  };
}
