"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { ChatContainer } from "@/components/chat/chat-container";
import { EmbeddedChatContext } from "@/components/chat/embedded-chat-context";
import { ChatScope, useConversationStore } from "@/stores";
import { useUrlState } from "@/hooks/use-url-state";
import { useConversations } from "@/hooks/use-conversations";
import { useProjectTaskWorkspace } from "@/hooks/use-project-tasks";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import type { Project } from "@/types/projects";
import type { TaskStatus } from "@/lib/tasks-api";
import { ProjectNativeRunView } from "./project-native-run-view";
import { TaskWorkflowLauncher } from "./task-workflow-launcher";

export function ProjectTaskWorkspace({
  project,
  taskId,
  onBack,
}: {
  project: Project;
  taskId: string;
  onBack: () => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const taskLabels = useTranslations("durableTasks");
  const errors = useTranslations("errors");
  const workspace = useProjectTaskWorkspace(taskId);
  const [view, setView] = useState<"chat" | "workflow">("chat");
  const [selectedRun, setSelectedRun] = useUrlState("taskRun");
  if (workspace.isLoading) return <LoadingState variant="skeleton-list" rows={4} />;
  if (workspace.error)
    return (
      <ErrorState
        description={getErrorMessage(workspace.error, errors)}
        cta={{ label: taskLabels("retry"), onClick: () => void workspace.refetch() }}
      />
    );
  const data = workspace.data;
  if (!data || data.project_id !== project.id)
    return <ErrorState description={errors("forbidden")} />;
  const conversation = data.working_conversation;
  const run = data.runs.find((item) => item.id === selectedRun) ?? data.runs[0];
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label={data.task.title}>
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden />
          {t("back")}
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold break-words">{data.task.title}</h2>
          {data.task.description && (
            <p className="text-muted-foreground line-clamp-2 text-sm">{data.task.description}</p>
          )}
        </div>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          {t("status")}
          <select
            className="bg-background border-input min-h-10 rounded-lg border px-2"
            aria-label={t("status")}
            disabled={!data.can_edit || workspace.update.isPending}
            value={data.task.status}
            onChange={(e) => workspace.update.mutate(e.target.value as TaskStatus)}
          >
            {(
              [
                "planned",
                "in_progress",
                "waiting_for_user",
                "blocked",
                "done",
                "cancelled",
              ] as const
            ).map((status) => (
              <option key={status} value={status}>
                {taskLabels("status." + status)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-muted-foreground text-xs">{t("completionHint")}</p>
      {workspace.update.error && (
        <ErrorState description={getErrorMessage(workspace.update.error, errors)} />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant={view === "chat" ? "secondary" : "ghost"} onClick={() => setView("chat")}>
          {t("discussion")}
        </Button>
        <Button
          variant={view === "workflow" ? "secondary" : "ghost"}
          onClick={() => setView("workflow")}
        >
          {t("workflow")}
        </Button>
        {data.source_conversation && (
          <Button asChild size="sm" variant="ghost">
            <Link
              href={ROUTES.CHAT + "?id=" + encodeURIComponent(data.source_conversation.id)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("source")}
            </Link>
          </Button>
        )}
      </div>
      <div
        className={
          "grid min-h-0 flex-1 gap-3 " +
          (view === "chat" ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : "grid-cols-1")
        }
      >
        <div
          hidden={view !== "chat"}
          inert={view !== "chat"}
          aria-hidden={view !== "chat" || undefined}
          className={view === "chat" ? "flex min-h-0 min-w-0 flex-col" : "hidden"}
        >
          {conversation ? (
            <ChatScope
              key={conversation.id}
              agentId={data.task.assignee_agent_id ?? project.default_agent_id}
            >
              <TaskDiscussion
                conversationId={conversation.id}
                canWrite={data.can_edit && project.can_use}
              />
            </ChatScope>
          ) : (
            <div className="bg-card flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border p-6">
              <p className="text-muted-foreground text-sm">{t("noDiscussion")}</p>
              {data.can_edit && project.can_use && (
                <Button
                  disabled={workspace.ensureConversation.isPending}
                  onClick={() => workspace.ensureConversation.mutate()}
                >
                  {t("beginDiscussion")}
                </Button>
              )}
              {workspace.ensureConversation.error && (
                <ErrorState
                  description={getErrorMessage(workspace.ensureConversation.error, errors)}
                />
              )}
            </div>
          )}
        </div>
        <aside
          aria-label={t("workflow")}
          className={
            "min-h-0 min-w-0 flex-col gap-3 overflow-auto rounded-xl border p-3 " +
            (view === "chat" ? "hidden lg:flex" : "flex")
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              className="border-input bg-background min-h-10 max-w-full rounded-lg border px-3 text-sm"
              aria-label={t("selectRun")}
              disabled={!data.runs.length}
              value={run?.id ?? ""}
              onChange={(e) => setSelectedRun(e.target.value)}
            >
              {!data.runs.length && <option value="">{t("noRuns")}</option>}
              {data.runs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.workflow_name} · {item.id.slice(0, 8)}
                </option>
              ))}
            </select>
            {data.can_run && (
              <TaskWorkflowLauncher
                taskId={taskId}
                revision={data.task.revision}
                onStarted={(id) => setSelectedRun(id)}
              />
            )}
          </div>
          {run ? (
            <ProjectNativeRunView key={run.id} runId={run.id} detailsOnly={view === "chat"} />
          ) : (
            <p className="text-muted-foreground p-6 text-center text-sm">{t("noRuns")}</p>
          )}
        </aside>
      </div>
    </section>
  );
}
function TaskDiscussion({
  conversationId,
  canWrite,
}: {
  conversationId: string;
  canWrite: boolean;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const { selectConversation } = useConversations();
  const current = useConversationStore((state) => state.currentConversationId);
  const error = useConversationStore((state) => state.error);
  const draft = useRef("");
  const context = useMemo(
    () => ({
      canWrite,
      composerCopy: { placeholder: t("composerPlaceholder"), sendLabel: t("composerSend") },
      draft: {
        read: () => draft.current,
        write: (value: string) => {
          draft.current = value;
        },
      },
      messageActions: () => null,
    }),
    [canWrite, t],
  );
  useEffect(() => {
    if (current !== conversationId) void selectConversation(conversationId);
  }, [current, conversationId, selectConversation]);
  return (
    <div className="relative flex min-h-[24rem] min-w-0 flex-1 flex-col overflow-hidden rounded-xl border">
      {error ? (
        <div role="alert" className="p-4 text-sm">
          {error}
          <Button variant="outline" onClick={() => void selectConversation(conversationId)}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <EmbeddedChatContext.Provider value={context}>
          <ChatContainer
            requestedConversationId={conversationId}
            holdSending={current !== conversationId}
            emptyState={() => (
              <p className="text-muted-foreground p-4 text-sm">{t("firstMessage")}</p>
            )}
          />
        </EmbeddedChatContext.Provider>
      )}
    </div>
  );
}
