"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { ROUTES } from "@/lib/constants";
import { useRouter } from "@/lib/locale-navigation";
import { projectFlowApi } from "@/lib/project-flow-api";
import { qk } from "@/lib/query-keys";

/** Links to a bound project conversation reopen its production context. */
export function FlowConversationRoute({
  projectId,
  conversationId,
}: {
  projectId: string;
  conversationId: string;
}) {
  const router = useRouter();
  const { data } = useQuery({
    queryKey: qk.projects.flow(projectId),
    queryFn: () => projectFlowApi.get(projectId),
  });
  const node = data?.nodes.find((n) => n.conversation_id === conversationId);
  useEffect(() => {
    if (node && new URLSearchParams(location.search).get("id") === conversationId)
      router.replace(
        `${ROUTES.PROJECT_DETAIL(projectId)}?tab=production&node=${encodeURIComponent(node.key)}`,
      );
  }, [node, projectId, conversationId, router]);
  return null;
}
