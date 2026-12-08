"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/api-error";
import {
  projectFlowApi,
  type BuildSignoff,
  type DecisionCreate,
  type DeliverableCreate,
  type ExecutionStart,
  type ProjectFlow,
} from "@/lib/project-flow-api";
import { qk } from "@/lib/query-keys";
import { isDeviceHandoff, pendingSignoffs } from "@/lib/project-flow-items";
import { listProjects } from "@/lib/projects-api";
import { useAuthStore } from "@/stores";
import type { Project } from "@/types/projects";

export function useProjectExecutions(projectId: string, node: string, enabled = true) {
  const client = useQueryClient();
  const key = qk.projects.executions(projectId, node);
  const query = useQuery({
    queryKey: key,
    enabled,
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

export function useMilestoneWorkflow(projectId: string, node: string) {
  const client = useQueryClient();
  const queryKey = qk.projects.milestoneWorkflow(projectId, node);
  const query = useQuery({
    queryKey,
    queryFn: () => projectFlowApi.milestoneWorkflow(projectId, node),
    refetchInterval: 15000,
  });
  const start = useMutation({
    mutationFn: ({ brief, reference }: { brief: string; reference: string }) =>
      projectFlowApi.startMilestoneWorkflow(projectId, node, brief, reference),
    onSuccess: () => client.invalidateQueries({ queryKey }),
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

export function useWorkflowProjectBindings(enabled: boolean) {
  return useQuery({
    queryKey: qk.projects.workflowBindings(),
    queryFn: projectFlowApi.workflowBindings,
    enabled,
  });
}

export function useRecentProjectFlows(projectIds: string[]) {
  return useQueries({ queries: projectIds.map(flowQuery) });
}

async function listReviewProjects(signal: AbortSignal) {
  const projects = new Map<string, Project>();
  const limit = 100;
  for (let skip = 0; ; skip += limit) {
    signal.throwIfAborted();
    const page = await listProjects({ search: "", skip, limit });
    for (const project of page.items) {
      if (project.can_use) projects.set(project.id, project);
    }
    if (!page.items.length || skip + page.items.length >= page.total) break;
  }
  return [...projects.values()];
}

export function useProjectSignoffs(enabled: boolean) {
  const userId = useAuthStore((state) => state.user?.id);
  const projects = useQuery({
    queryKey: qk.projects.reviewProjects(),
    queryFn: ({ signal }) => listReviewProjects(signal),
    enabled: enabled && !!userId,
  });
  const editable = enabled && userId ? (projects.data ?? []) : [];
  const flows = useQueries({ queries: editable.map(({ id }) => flowQuery(id)) });
  const items = editable
    .flatMap((project, index) =>
      pendingSignoffs(flows[index]?.data?.nodes ?? [], userId, project.owner_user_id)
        .filter(({ node, item }) => project.can_edit || isDeviceHandoff(node, item.id))
        .map((entry) => ({ project, ...entry })),
    )
    .sort((a, b) => b.item.created_at.localeCompare(a.item.created_at));
  return {
    items,
    isLoading: enabled && (projects.isLoading || flows.some((flow) => flow.isLoading)),
    error: enabled && (projects.error ?? flows.find((flow) => flow.isError)?.error),
    refetch: () => Promise.all([projects.refetch(), ...flows.map((flow) => flow.refetch())]),
  };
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
  const signoffBuild = useMutation({
    mutationFn: ({ executionId, data }: { executionId: string; data: BuildSignoff }) =>
      projectFlowApi.signoffBuild(projectId, executionId, data),
    onSuccess: save,
    onError,
  });
  return { ...query, initialize, openDiscussion, addDeliverable, decide, signoffBuild };
}
