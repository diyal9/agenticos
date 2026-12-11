"use client";

import { useCallback, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { qk } from "@/lib/query-keys";
import { ApiError } from "@/lib/api-error";
import {
  getWorkflowRun,
  getWorkflowRunGraph,
  listRunHistory,
  listWorkflowRunNodes,
} from "@/lib/workflows/runs-api";
import { isRunTerminal } from "@/lib/workflows/types";
import { stepDataOf } from "@/lib/workflows/step-data";
import {
  directInputFromGraph,
  clearNodeDebugSession,
  forgetNodeDebugSessions,
  nodeDebugSessionKey,
  readNodeDebugSession,
  serverNodeDebugSession,
  subscribeNodeDebugSessions,
  writeNodeDebugSession,
  type NodeDebugResultSnapshot,
  type NodeDebugSession,
} from "@/lib/workflows/debug-session";

let observingAuthentication = false;

function refusedSampleRead(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

function observeAuthentication() {
  if (observingAuthentication) return;
  observingAuthentication = true;
  // Remain subscribed after the editor unmounts so signing out elsewhere still
  // removes this account's temporary inputs from the current browser tab.
  useAuthStore.subscribe((next, previous) => {
    const owner = previous.sessionOwnerId ?? previous.user?.id;
    if (
      owner &&
      (next.sessionGeneration !== previous.sessionGeneration ||
        (next.sessionOwnerId ?? next.user?.id) !== owner)
    ) {
      forgetNodeDebugSessions(owner);
    }
  });
}

/** Unsaved test input and execution pointers, separated by account, tenant and node. */
export function useNodeDebugSession(workflowId: string, nodeId: string) {
  const userId = useAuthStore((state) =>
    state.isAuthenticated ? (state.sessionOwnerId ?? state.user?.id) : null,
  );
  const generation = useAuthStore((state) => state.sessionGeneration);
  const orgId = useOrgStore((state) => state.activeOrgId);
  const key = userId && orgId ? nodeDebugSessionKey({ userId, orgId, workflowId, nodeId }) : null;
  const read = useCallback(() => readNodeDebugSession(key), [key]);
  const envelope = useSyncExternalStore(subscribeNodeDebugSessions, read, serverNodeDebugSession);
  useEffect(observeAuthentication, []);
  const update = useCallback(
    (patch: Partial<NodeDebugSession>) => {
      const auth = useAuthStore.getState();
      if (
        key &&
        (auth.sessionOwnerId ?? auth.user?.id) === userId &&
        auth.sessionGeneration === generation &&
        useOrgStore.getState().activeOrgId === orgId
      ) {
        writeNodeDebugSession(key, patch);
      }
    },
    [key, userId, generation, orgId],
  );
  return {
    ...envelope,
    setInputOrigin: useCallback(
      (inputOrigin: NodeDebugSession["inputOrigin"]) => update({ inputOrigin }),
      [update],
    ),
    setInputText: useCallback((inputText: string) => update({ inputText }), [update]),
    setInputMode: useCallback((inputMode: "fields" | "json") => update({ inputMode }), [update]),
    setFieldDrafts: useCallback(
      (fieldDrafts: Record<string, string>) => update({ fieldDrafts }),
      [update],
    ),
    setSourceRunId: useCallback(
      (sourceRunId: string | undefined) => update({ sourceRunId }),
      [update],
    ),
    setResult: useCallback(
      (result: NodeDebugResultSnapshot) => update({ result, submission: undefined }),
      [update],
    ),
    setSubmission: useCallback(
      (submission: NodeDebugSession["submission"]) => update({ submission }),
      [update],
    ),
    clearResult: useCallback(() => update({ result: undefined }), [update]),
    clear: useCallback(() => {
      if (key) clearNodeDebugSession(key);
    }, [key]),
  };
}

/** One explicitly selected full run supplies the entire input sample, never a silent mixture. */
export function useNodeDebugSamples(workflowId: string, sourceRunId?: string, nodeId?: string) {
  const instance = useId();
  const userId = useAuthStore((state) =>
    state.isAuthenticated ? (state.sessionOwnerId ?? state.user?.id) : null,
  );
  const orgId = useOrgStore((state) => state.activeOrgId);
  const generation = useAuthStore((state) => state.sessionGeneration);
  const authority = Boolean(userId && orgId);
  const query = useMemo(
    () => ({ workflowId, ...(nodeId ? {} : { stepTest: false }), limit: 25, page: 0 }),
    [workflowId, nodeId],
  );
  const history = useInfiniteQuery({
    queryKey: [...qk.workflows.runHistory(query), "node-samples", orgId, userId, generation],
    queryFn: ({ pageParam }) => listRunHistory({ ...query, page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.items.length > 0 &&
      pages.reduce((count, page) => count + page.items.length, 0) < last.total
        ? pages.length
        : undefined,
    enabled: authority,
    refetchOnMount: "always",
  });
  const available = useMemo(
    () =>
      (history.data?.pages.flatMap((page) => page.items) ?? []).filter(
        (run) =>
          run.workflow_id === workflowId &&
          (!run.tested_step || (nodeId !== undefined && run.tested_step.node_id === nodeId)) &&
          isRunTerminal(run.status),
      ),
    [history.data, workflowId, nodeId],
  );
  const scope = JSON.stringify([userId, orgId, workflowId, generation, nodeId]);
  const [defaultRun, setDefaultRun] = useState<{ scope: string; runId: string } | null>(null);
  const first = available.find((run) => run.status === "succeeded")?.id ?? available[0]?.id;
  // Seed this authority scope once; loading another history page must not silently switch samples.
  if (first && defaultRun?.scope !== scope) setDefaultRun({ scope, runId: first });
  const selectedRunId =
    sourceRunId ?? (defaultRun?.scope === scope ? defaultRun.runId : first) ?? null;
  const selected = useQuery({
    queryKey: [
      ...qk.workflows.run(selectedRunId ?? ""),
      "node-sample",
      orgId,
      userId,
      generation,
      instance,
    ],
    queryFn: () => getWorkflowRun(selectedRunId as string),
    enabled: authority && selectedRunId !== null,
    retry: false,
    gcTime: 0,
  });
  const run =
    selected.data?.workflow_id === workflowId &&
    (!selected.data.tested_step ||
      (nodeId !== undefined && selected.data.tested_step.node_id === nodeId)) &&
    isRunTerminal(selected.data.status) &&
    !refusedSampleRead(selected.error) &&
    !refusedSampleRead(history.error)
      ? selected.data
      : null;
  const nodes = useQuery({
    queryKey: [
      ...qk.workflows.runNodes(selectedRunId ?? ""),
      "node-sample",
      orgId,
      userId,
      generation,
      instance,
    ],
    queryFn: () => listWorkflowRunNodes(selectedRunId as string),
    enabled: authority && run !== null && !run.tested_step,
    retry: false,
    gcTime: 0,
  });
  const stepGraph = useQuery({
    queryKey: [
      ...qk.workflows.runGraph(selectedRunId ?? ""),
      "node-sample",
      orgId,
      userId,
      generation,
      instance,
      nodeId,
    ],
    queryFn: () => getWorkflowRunGraph(selectedRunId as string),
    enabled: authority && run !== null && Boolean(run.tested_step),
    retry: false,
    gcTime: 0,
  });
  const stepInput =
    run?.tested_step && nodeId && stepGraph.data && !stepGraph.error
      ? directInputFromGraph(stepGraph.data, nodeId)
      : null;
  const data = useMemo(
    () =>
      run && !run.tested_step && nodes.data && !refusedSampleRead(nodes.error)
        ? stepDataOf(run.id, nodes.data.items)
        : {},
    [run, nodes.data, nodes.error],
  );
  const runs =
    run && !available.some((item) => item.id === run.id) ? [run, ...available] : available;
  return {
    runs,
    run,
    selectedRunId,
    data,
    stepInput,
    isLoading:
      history.isLoading ||
      (selectedRunId !== null && selected.isLoading) ||
      (run !== null && !run.tested_step && nodes.isLoading) ||
      (Boolean(run?.tested_step) && stepGraph.isLoading),
    error: history.error ?? selected.error ?? nodes.error ?? stepGraph.error,
    hasMore: history.hasNextPage,
    loadingMore: history.isFetchingNextPage,
    loadMore: () => history.fetchNextPage(),
    refused:
      selectedRunId !== null &&
      !selected.isLoading &&
      ([selected.error, nodes.error, stepGraph.error].some(
        (error) => error instanceof ApiError && [401, 403, 404].includes(error.status),
      ) ||
        (selected.data !== undefined && run === null) ||
        (Boolean(run?.tested_step) && stepGraph.data !== undefined && stepInput === null)),
    refetch: () => {
      if (!authority) return Promise.resolve([]);
      const reads: Promise<unknown>[] = [history.refetch()];
      if (selectedRunId !== null) reads.push(selected.refetch());
      if (run !== null && !run.tested_step) reads.push(nodes.refetch());
      if (run?.tested_step) reads.push(stepGraph.refetch());
      return Promise.all(reads);
    },
  };
}
