"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { qk } from "@/lib/query-keys";
import {
  archiveTeamWorkflowTemplate,
  instantiateTeamWorkflowTemplate,
  listTeamWorkflowTemplates,
  saveTeamWorkflowTemplate,
  updateTeamWorkflowTemplateVersion,
} from "@/lib/workflows/team-templates-api";

export function useTeamWorkflowTemplates(includeArchived = false, enabled = true) {
  return useQuery({
    queryKey: qk.workflowTemplates.list(includeArchived),
    queryFn: () => listTeamWorkflowTemplates(includeArchived),
    enabled,
  });
}

export function useTeamWorkflowTemplateMutations() {
  const client = useQueryClient();
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: qk.workflowTemplates.all() });
  };
  return {
    save: useMutation({ mutationFn: saveTeamWorkflowTemplate, onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, version }: { id: string; version: number }) =>
        updateTeamWorkflowTemplateVersion(id, version),
      onSuccess: refresh,
    }),
    archive: useMutation({
      mutationFn: ({ id, archived }: { id: string; archived: boolean }) =>
        archiveTeamWorkflowTemplate(id, archived),
      onSuccess: refresh,
    }),
    instantiate: useMutation({
      mutationFn: ({ id, version, name }: { id: string; version: number; name: string }) =>
        instantiateTeamWorkflowTemplate(id, version, name),
      onSuccess: async () => {
        await client.invalidateQueries({ queryKey: qk.workflows.list() });
      },
    }),
  };
}
