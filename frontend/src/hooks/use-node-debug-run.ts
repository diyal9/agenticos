"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { ApiError } from "@/lib/api-error";
import { qk } from "@/lib/query-keys";
import {
  cancelWorkflowRun,
  getWorkflowRun,
  getWorkflowRunGraph,
  listWorkflowRunNodes,
} from "@/lib/workflows/runs-api";
import { isRunTerminal } from "@/lib/workflows/types";

/** Each mounted inspector obtains fresh authorization before reading execution content. */
export function useNodeDebugRun(
  runId: string,
  workflowId: string,
  nodeId: string,
  { requireStep = true }: { requireStep?: boolean } = {},
) {
  const t = useTranslations("workflows.nodeDebug");
  const instance = useId();
  const userId = useAuthStore((state) =>
    state.isAuthenticated ? (state.sessionOwnerId ?? state.user?.id) : null,
  );
  const generation = useAuthStore((state) => state.sessionGeneration);
  const orgId = useOrgStore((state) => state.activeOrgId);
  const authority = Boolean(userId && orgId);
  const client = useQueryClient();
  const scope = [
    "node-debug-read",
    userId,
    orgId,
    generation,
    instance,
    workflowId,
    nodeId,
    requireStep,
  ];
  const runKey = [...qk.workflows.run(runId), ...scope];
  const graphKey = [...qk.workflows.runGraph(runId), ...scope];
  const nodesKey = [...qk.workflows.runNodes(runId), ...scope];
  const metadata = useQuery({
    queryKey: runKey,
    queryFn: async () => {
      const run = await getWorkflowRun(runId);
      if (run.workflow_id !== workflowId || (requireStep && run.tested_step?.node_id !== nodeId))
        throw new ApiError(404, t("historyUnavailable"));
      return run;
    },
    enabled: authority,
    retry: false,
    gcTime: 0,
    refetchInterval: (query) =>
      query.state.data && !isRunTerminal(query.state.data.status) ? 2000 : false,
  });
  const admitted = authority && metadata.data !== undefined && metadata.error === null;
  const graph = useQuery({
    queryKey: graphKey,
    queryFn: async () => {
      const snapshot = await getWorkflowRunGraph(runId);
      if (
        !snapshot.nodes.some((node) => node.id === nodeId) ||
        (requireStep && (snapshot.nodes.length !== 1 || snapshot.entry_node_id !== nodeId))
      )
        throw new ApiError(404, t("historyUnavailable"));
      return snapshot;
    },
    enabled: admitted,
    retry: false,
    gcTime: 0,
  });
  const validated = admitted && graph.data !== undefined && graph.error === null;
  const nodes = useQuery({
    queryKey: nodesKey,
    queryFn: () => listWorkflowRunNodes(runId),
    enabled: validated,
    retry: false,
    gcTime: 0,
    refetchInterval: metadata.data && !isRunTerminal(metadata.data.status) ? 2000 : false,
  });
  const error = metadata.error ?? graph.error ?? nodes.error;
  const executionScope = JSON.stringify([userId, orgId, generation, runId]);
  const live = metadata.data !== undefined && !isRunTerminal(metadata.data.status);
  const [end, setEnd] = useState<{ scope: string; at: number | null } | null>(null);
  if (live && end?.scope !== executionScope) setEnd({ scope: executionScope, at: null });
  if (metadata.data && !live && end?.scope === executionScope && end.at === null)
    setEnd({ scope: executionScope, at: metadata.dataUpdatedAt });
  const endedAt = end?.scope === executionScope ? end.at : null;
  const finalRead = useRef<string | null>(null);
  const refetchNodes = nodes.refetch;
  useEffect(() => {
    if (!validated || endedAt === null) return;
    const checkpoint = JSON.stringify([executionScope, endedAt]);
    if (finalRead.current === checkpoint) return;
    finalRead.current = checkpoint;
    // A live read can finish before the terminal transaction's output is visible.
    // Refresh once after observing the terminal metadata, even when polling stops.
    void refetchNodes({ cancelRefetch: true });
  }, [validated, endedAt, executionScope, refetchNodes]);
  const readable = validated && error === null;
  const currentScope = () => {
    const auth = useAuthStore.getState();
    return (
      auth.isAuthenticated &&
      (auth.sessionOwnerId ?? auth.user?.id) === userId &&
      auth.sessionGeneration === generation &&
      useOrgStore.getState().activeOrgId === orgId
    );
  };
  const cancel = useMutation({
    onMutate: () => ({ userId, orgId, generation }),
    mutationFn: async () => {
      if (!currentScope() || !readable) throw new ApiError(403, t("historyUnavailable"));
      return cancelWorkflowRun(runId);
    },
    onSuccess: (run, _, admittedScope) => {
      if (
        !currentScope() ||
        admittedScope.userId !== userId ||
        admittedScope.orgId !== orgId ||
        admittedScope.generation !== generation
      )
        return;
      client.setQueryData(runKey, run);
      void client.invalidateQueries({ queryKey: nodesKey });
      void client.invalidateQueries({ queryKey: qk.workflows.runs(workflowId) });
    },
    retry: false,
  });
  return {
    run: readable ? (metadata.data ?? null) : null,
    nodes: readable ? (nodes.data?.items ?? []) : [],
    graph: readable ? (graph.data ?? null) : null,
    error,
    refused: error instanceof ApiError && [401, 403, 404].includes(error.status),
    isLoading:
      authority &&
      (metadata.isLoading || (admitted && graph.isLoading) || (validated && nodes.isLoading)),
    refetch: async () => {
      if (!currentScope()) return;
      const result = await metadata.refetch();
      if (result.error || !currentScope()) return;
      const snapshot = await graph.refetch();
      if (!snapshot.error && currentScope()) await nodes.refetch();
    },
    cancel,
  };
}
