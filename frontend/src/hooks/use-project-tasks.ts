"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTenantGuard, useTenantId } from "@/hooks/use-organizations";
import { useAuthStore } from "@/stores/auth-store";
import { qk } from "@/lib/query-keys";
import {
  getProjectTaskBoard,
  createProjectTask,
  getProjectTaskWorkspace,
  ensureTaskWorkingConversation,
  startTaskWorkflow,
  type ProjectTaskCreate,
  type ProjectTaskFilters,
  type ProjectTaskWorkspace,
  type TaskWorkflowStart,
} from "@/lib/project-task-api";
import { updateDurableTask, type DurableTask, type TaskStatus } from "@/lib/tasks-api";
import { refreshRunLists } from "@/hooks/use-workflow-runs";
function useTaskIdentity() {
  const tenant = useTenantId();
  const user = useAuthStore((state) => state.user?.id);
  const guard = useTenantGuard();
  return {
    scope: (user ?? "-") + ":" + (tenant ?? "-"),
    ready: !!tenant && !!user,
    current: () => guard(tenant) && useAuthStore.getState().user?.id === user,
  };
}
/** Explicitly ensure a working conversation; never creates it from a read. */
export function useBeginTaskWork() {
  return useMutation({ mutationFn: (taskId: string) => ensureTaskWorkingConversation(taskId) });
}
export function useProjectTasks(projectId: string, skip = 0, options: ProjectTaskFilters = {}) {
  const identity = useTaskIdentity();
  const client = useQueryClient();
  const search = options.q?.trim();
  const filters =
    search || options.status
      ? { ...(search ? { q: search } : {}), ...(options.status ? { status: options.status } : {}) }
      : undefined;
  const query = useQuery({
    queryKey: qk.projects.projectTaskPage(identity.scope, projectId, skip, filters),
    queryFn: ({ signal }) =>
      filters
        ? getProjectTaskBoard(projectId, skip, signal, filters)
        : getProjectTaskBoard(projectId, skip, signal),
    enabled: identity.ready && !!projectId,
  });
  const refresh = () => {
    if (!identity.current()) return;
    void client.invalidateQueries({
      queryKey: qk.projects.projectTasks(identity.scope, projectId),
    });
    void client.invalidateQueries({ queryKey: qk.durableTasks.all(identity.scope) });
  };
  const create = useMutation({
    mutationFn: (data: ProjectTaskCreate) => createProjectTask(projectId, data),
    onMutate: () => ({ current: identity.current, refresh }),
    onSuccess: (_data, _variables, started) => {
      if (started?.current()) started.refresh();
    },
  });
  const update = useMutation({
    mutationFn: ({ task, status }: { task: DurableTask; status: TaskStatus }) =>
      updateDurableTask(task, status),
    onMutate: () => ({ current: identity.current, refresh }),
    onSuccess: (_data, _variables, started) => {
      if (started?.current()) started.refresh();
    },
  });
  const begin = useBeginTaskWork();
  return { ...query, create, update, begin, refresh };
}
export function useProjectTaskWorkspace(taskId: string) {
  const identity = useTaskIdentity();
  const client = useQueryClient();
  const key = qk.projects.taskWorkspace(identity.scope, taskId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getProjectTaskWorkspace(taskId, signal),
    enabled: identity.ready && !!taskId,
    refetchInterval: 5000,
  });
  const snapshot = () => ({
    current: identity.current,
    key,
    scope: identity.scope,
    projectId: query.data?.project_id,
  });
  const ensureConversation = useMutation({
    mutationFn: () => ensureTaskWorkingConversation(taskId),
    onMutate: snapshot,
    onSuccess: (conversation, _variables, started) => {
      if (started?.current())
        client.setQueryData<ProjectTaskWorkspace>(started.key, (old) =>
          old ? { ...old, working_conversation: conversation } : old,
        );
    },
  });
  const startWorkflow = useMutation({
    mutationFn: (input: TaskWorkflowStart) => startTaskWorkflow(taskId, input),
    onMutate: snapshot,
    onSuccess: (run, _variables, started) => {
      if (!started?.current()) return;
      void client.invalidateQueries({ queryKey: started.key });
      refreshRunLists(client, run.workflow_id, started.projectId);
    },
  });
  const update = useMutation({
    mutationFn: (status: TaskStatus) => {
      // i18n-exempt: internal invariant, never interface copy.
      if (!query.data) throw new Error("Task workspace is not loaded");
      return updateDurableTask(query.data.task, status);
    },
    onMutate: snapshot,
    onSuccess: (_data, _variables, started) => {
      if (!started?.current()) return;
      void client.invalidateQueries({ queryKey: started.key });
      if (started.projectId)
        void client.invalidateQueries({
          queryKey: qk.projects.projectTasks(started.scope, started.projectId),
        });
    },
  });
  return { ...query, ensureConversation, startWorkflow, update };
}
