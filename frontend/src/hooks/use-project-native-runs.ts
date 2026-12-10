"use client";

import { useQuery } from "@tanstack/react-query";
import { listProjectWorkflowRuns, type ProjectRunView } from "@/lib/project-workflow-runs-api";
import { qk } from "@/lib/query-keys";

export function useProjectNativeRuns(projectId: string, view: ProjectRunView, page: number) {
  const query = useQuery({
    queryKey: qk.projects.workflowRuns(projectId, view, page),
    queryFn: () => listProjectWorkflowRuns(projectId, view, page),
    refetchInterval: view === "current" ? 3000 : false,
    refetchOnMount: "always",
  });
  return {
    data: query.data,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
  };
}
