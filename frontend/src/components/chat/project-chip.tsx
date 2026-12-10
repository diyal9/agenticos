"use client";

import { ProjectAvatar } from "@/components/projects/project-avatar";

import { useEffect } from "react";
import Link from "next/link";
import { ChevronDown, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

import { useProjectFolder } from "@/hooks/use-project-folder";
import { useShell } from "@/hooks/use-shell";
import { isDesktopShell } from "@/lib/desktop/shell";
import { useWorkOnStore } from "@/stores/work-on-store";
import { ProjectPickerDialog } from "@/components/projects/project-picker-dialog";
import { useProjectOfConversation } from "@/hooks/use-projects";
import { getProject } from "@/lib/projects-api";
import { ROUTES } from "@/lib/constants";
import { qk } from "@/lib/query-keys";
import { useAgentSelectionStore, useConversationStore } from "@/stores";

/**
 * The project a chat is in, above the composer.
 *
 * Before the first message it is a choice - picked from the `+`, or arriving as
 * `?project=` from a project's New chat - and can be dropped. Once the chat
 * exists it is a fact, and a link to the project's files and instructions.
 */
export function ProjectChip({
  conversationId,
  pickerOpen,
  onPickerOpenChange,
  showScope = false,
}: {
  showScope?: boolean;
  conversationId: string | null;
  pickerOpen: boolean;
  onPickerOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("projects");
  const common = useTranslations("common");
  const pending = useConversationStore((state) => state.pendingProjectId);
  const setPending = useConversationStore((state) => state.setPendingProjectId);
  const selectAgent = useAgentSelectionStore((state) => state.select);

  const { data: started } = useProjectOfConversation(conversationId);
  const projectId = conversationId === null ? pending : (started ?? null);

  const shell = useShell();
  const local = useProjectFolder(projectId);
  const {
    data: project,
    isError: unreadable,
    refetch,
  } = useQuery({
    queryKey: qk.projects.detail(projectId ?? ""),
    queryFn: () => getProject(projectId as string),
    enabled: projectId !== null,
    retry: false,
  });

  useEffect(() => {
    if (conversationId !== null || !isDesktopShell(shell) || !local.available) return;
    if (pending === null) {
      useWorkOnStore.getState().applyProject(null, null);
    } else if (local.scopeKey !== null) {
      // This personal preference is independent of metadata loading. The server
      // still checks project access before starting any local operation.
      useWorkOnStore.getState().applyProject(local.scopeKey, local.target);
    }
  }, [conversationId, shell, local.available, local.scopeKey, local.target, pending]);

  return (
    <>
      {projectId !== null && unreadable && (
        <span className="text-destructive inline-flex flex-wrap items-center gap-2 text-xs">
          <span role="alert">
            {t("projectDiscussion")} · {common("error")}
          </span>
          <button type="button" onClick={() => void refetch()} className="underline">
            {common("retry")}
          </button>
          {conversationId === null && (
            <button type="button" onClick={() => setPending(null)} className="underline">
              {t("standaloneDiscussion")}
            </button>
          )}
        </span>
      )}
      {showScope &&
        projectId === null &&
        (conversationId === null || started === null) &&
        (conversationId === null ? (
          <button
            type="button"
            data-chat-scope-label
            aria-label={t("pickTitle")}
            onClick={() => onPickerOpenChange(true)}
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-1 py-1 text-xs focus-visible:outline-2"
          >
            {t("standaloneDiscussion")}
            <ChevronDown className="size-3" aria-hidden />
          </button>
        ) : (
          <span data-chat-scope-label className="text-muted-foreground text-xs">
            {t("standaloneDiscussion")}
          </span>
        ))}
      {showScope && projectId !== null && project && (
        <span className="text-muted-foreground me-2 shrink-0 text-xs">
          {t("projectDiscussion")}
        </span>
      )}
      {projectId !== null && project && (
        // The agent picker's own chip beside it - its fill, its radius, a 24px
        // mark where the avatar sits - so the two read as one row of choices.
        <span className="bg-foreground/[0.06] text-foreground inline-flex max-w-48 min-w-0 items-center gap-1.5 rounded-lg py-1 pr-1.5 pl-1">
          <ProjectAvatar name={project.name} size="sm" />
          <Link
            href={
              showScope
                ? `${ROUTES.PROJECT_DETAIL(project.id)}?tab=chats`
                : ROUTES.PROJECT_DETAIL(project.id)
            }
            className="truncate text-sm font-medium hover:underline"
          >
            {project.name}
          </Link>
          {conversationId === null && (
            <button
              type="button"
              aria-label={t("leaveProject", { name: project.name })}
              onClick={() => setPending(null)}
              className="text-muted-foreground hover:text-foreground rounded-full p-0.5"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          )}
        </span>
      )}
      <ProjectPickerDialog
        open={pickerOpen}
        onOpenChange={onPickerOpenChange}
        selectedId={pending}
        onPick={(picked) => {
          setPending(picked?.id ?? null);
          if (picked?.default_agent_id) selectAgent(picked.default_agent_id);
        }}
      />
    </>
  );
}
