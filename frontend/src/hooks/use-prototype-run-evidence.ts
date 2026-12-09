"use client";

import { useQuery } from "@tanstack/react-query";
import { qk } from "@/lib/query-keys";
import {
  getWorkflowRun,
  getWorkflowRunGraph,
  listWorkflowRunNodes,
} from "@/lib/workflows/runs-api";

export function usePrototypeRunEvidence(runId: string, enabled: boolean) {
  return useQuery({
    queryKey: qk.projects.prototypeEvidence(runId),
    queryFn: async () => {
      const [run, nodes, graph] = await Promise.all([
        getWorkflowRun(runId),
        listWorkflowRunNodes(runId),
        getWorkflowRunGraph(runId),
      ]);
      return { run, nodes: nodes.items, graph };
    },
    enabled,
    retry: false,
  });
}
