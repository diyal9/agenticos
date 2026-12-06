"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/api-error";
import {
  projectFlowApi,
  type DecisionCreate,
  type DeliverableCreate,
  type ExecutionStart,
  type ProjectFlow,
} from "@/lib/project-flow-api";
import { qk } from "@/lib/query-keys";

export function useProjectExecutions(projectId: string, node: string) {
  const client = useQueryClient();
  const key = qk.projects.executions(projectId, node);
  const query = useQuery({
    queryKey: key,
    queryFn: () => projectFlowApi.executions(projectId, node),
    retry: false,
    refetchInterval: (q) => (q.state.data?.runs.length ? 10000 : false),
  });
  const start = useMutation({
    mutationFn: (data: ExecutionStart) => projectFlowApi.startExecution(projectId, node, data),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  return { query, start };
}

function flowQuery(projectId: string) {
  return {
    queryKey: qk.projects.flow(projectId),
    queryFn: () => projectFlowApi.get(projectId),
    refetchInterval: 15000,
  };
}

export function useRecentProjectFlows(projectIds: string[]) {
  return useQueries({ queries: projectIds.map(flowQuery) });
}

export function useProjectFlowDetails(projectId: string, enabled = true) {
  return useQuery({ ...flowQuery(projectId), enabled });
}

export function useProjectFlow(projectId: string) {
  const client = useQueryClient();
  const t = useTranslations("errors");
  const key = qk.projects.flow(projectId);
  const query = useProjectFlowDetails(projectId);
  const save = (value: ProjectFlow) => client.setQueryData(key, value);
  const onError = (error: Error) => {
    toast.error(getErrorMessage(error, t));
    void client.invalidateQueries({ queryKey: key });
  };
  const initialize = useMutation({
    mutationFn: () => projectFlowApi.initialize(projectId),
    onSuccess: save,
    onError,
  });
  const openDiscussion = useMutation({
    mutationFn: ({ nodeKey, title }: { nodeKey: string; title: string }) =>
      projectFlowApi.openDiscussion(projectId, nodeKey, title),
    onSuccess: (flow) => {
      save(flow);
      void client.invalidateQueries({ queryKey: qk.conversations.list() });
      void client.invalidateQueries({ queryKey: qk.conversations.inProject(projectId) });
    },
    onError,
  });
  const addDeliverable = useMutation({
    mutationFn: ({ nodeKey, data }: { nodeKey: string; data: DeliverableCreate }) =>
      projectFlowApi.addDeliverable(projectId, nodeKey, data),
    onSuccess: save,
    onError,
  });
  const decide = useMutation({
    mutationFn: ({
      nodeKey,
      deliverableId,
      data,
    }: {
      nodeKey: string;
      deliverableId: string;
      data: DecisionCreate;
    }) => projectFlowApi.decide(projectId, nodeKey, deliverableId, data),
    onSuccess: save,
    onError,
  });
  return { ...query, initialize, openDiscussion, addDeliverable, decide };
}
