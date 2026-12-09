"use client";

import { useWorkflows, useWorkflowLaunchCatalog } from "@/hooks/use-workflows";
import type { WorkflowRead } from "@/lib/workflows/types";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";

/** Match project resources to their authorized run summaries. A failed lookup cannot authorize a new start. */
export function useProjectWorkflowEntries(projectId: string, enabled: boolean) {
  const catalog = useWorkflows({ projectId, enabled });
  const bindings = useWorkflowLaunchCatalog(enabled && catalog.workflows.length > 0);
  const error = catalog.error ?? bindings.error;
  const entries = new Map<string, { workflow: WorkflowRead; binding: WorkflowProjectBinding }>();
  if (enabled && !error) {
    const byId = new Map(catalog.workflows.map((w) => [w.id, w]));
    for (const binding of bindings.data?.bindings ?? []) {
      const workflow = byId.get(binding.workflow_id);
      if (workflow && binding.project_id === projectId)
        entries.set(workflow.id, { workflow, binding });
    }
  }
  return {
    entries,
    error,
    isLoading: enabled && (catalog.isLoading || bindings.isLoading),
    retry: () => (catalog.error ? catalog.refetch() : bindings.refetch()),
  };
}
