"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";

import { getProject } from "@/lib/projects-api";
import { qk } from "@/lib/query-keys";
import { setUrlParam } from "@/lib/utils";
import { useAgentSelectionStore, useAuthStore, useConversationStore, useOrgStore } from "@/stores";
import type { Organization } from "@/types";
import { chatNavigationKey } from "@/stores/conversation-store";
import { useConversations } from "@/hooks/use-conversations";
import { serverFallbackOrg } from "@/hooks/use-organizations";

/**
 * Explicit new-chat links from projects, the desktop shell, and pinned agents.
 * Plain /chat resumes the open thread. Handle requests at the route so they
 * work while the chat is mounted, including when its composer is unavailable.
 */
export function useChatWith(): void {
  const params = useSearchParams();
  const agentId = params.get("with");
  const projectId = params.get("project") || null;
  const request = params.get("new");
  const select = useAgentSelectionStore((state) => state.select);
  const conversationApi = useConversationStore.useApi();
  const queryClient = useQueryClient();
  const { startNewChat } = useConversations();
  const consumed = useRef<string | null>(null);
  const navigationRequest = useConversationStore((state) => state.chatNavigationRequest);

  useEffect(() => {
    const key = chatNavigationKey(params);
    if (!key) {
      consumed.current = null;
      return;
    }
    const navigation = conversationApi.getState();
    if (navigation.chatNavigationPending && navigation.chatNavigationTarget !== key) return;
    const consumption = `${key}:${navigationRequest}`;
    if (consumed.current === consumption) return;
    consumed.current = consumption;
    void startNewChat(projectId);
    conversationApi.getState().finishChatNavigation(navigationRequest);
    if (request) setUrlParam("new", null);
    if (agentId) setUrlParam("with", null);
    if (projectId === null) {
      if (agentId) select(agentId);
      return;
    }
    setUrlParam("project", null);

    // The lookup can finish after the user has moved on to another draft or chat.
    const { composerFocusRequest } = conversationApi.getState();
    const account = useAuthStore.getState().user?.id;
    const fallbackTenant = () => {
      const orgs = queryClient.getQueryData<Organization[]>(qk.organizations.list());
      return serverFallbackOrg(orgs ?? [])?.id ?? null;
    };
    const startedIn = useOrgStore.getState().activeOrgId ?? fallbackTenant();
    const stillDraft = () => {
      const draft = conversationApi.getState();
      // A request without an explicit organization uses the backend fallback,
      // which the organization list may only identify after the request starts.
      const fallback = fallbackTenant();
      const currentTenant = useOrgStore.getState().activeOrgId ?? fallback;
      return (
        useAuthStore.getState().user?.id === account &&
        currentTenant === (startedIn ?? fallback) &&
        draft.composerFocusRequest === composerFocusRequest &&
        draft.currentConversationId === null &&
        draft.pendingProjectId === projectId
      );
    };

    void queryClient
      .fetchQuery({
        queryKey: qk.projects.detail(projectId),
        queryFn: () => getProject(projectId),
        retry: false,
      })
      .then(
        (project) => {
          if (project.default_agent_id && stillDraft()) select(project.default_agent_id);
        },
        () => {
          // The chosen scope stays explicit. Its chip shows the failed lookup;
          // only the person can choose to start outside the project.
        },
      );
  }, [
    request,
    agentId,
    projectId,
    select,
    startNewChat,
    conversationApi,
    queryClient,
    params,
    navigationRequest,
  ]);
}
