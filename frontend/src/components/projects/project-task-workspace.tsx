"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import { Button, Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { RunAnswer } from "@/components/workflows/runs/run-answer";
import { NodeRunStatusLabel, WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { ChatContainer } from "@/components/chat/chat-container";
import { EmbeddedChatContext } from "@/components/chat/embedded-chat-context";
import { ChatScope, useConversationStore } from "@/stores";
import { useUrlState } from "@/hooks/use-url-state";
import { useConversations } from "@/hooks/use-conversations";
import { useProjectTaskWorkspace } from "@/hooks/use-project-tasks";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import type { Project } from "@/types/projects";
import type { TaskStatus } from "@/lib/tasks-api";
import type { WorkflowNodeRunRead } from "@/lib/workflows/types";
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
  const [mobileView, setMobileView] = useState<"nodes" | "discussion" | "deliverables">(
    "discussion",
  );
  const [graphOpen, setGraphOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [selectedNode, setSelectedNode] = useState<{ runId: string; nodeId: string } | null>(null);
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
  const selectedNodeId =
    selectedNode && run && selectedNode.runId === run.id ? selectedNode.nodeId : null;
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label={data.task.title}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 sm:flex sm:flex-wrap sm:items-start">
        <Button variant="ghost" size="sm" onClick={onBack} className="justify-self-start">
          <ArrowLeft className="size-4" aria-hidden />
          {t("back")}
        </Button>
        <div className="col-span-2 row-start-2 min-w-0 sm:col-auto sm:row-auto sm:flex-1">
          <h2 className="text-lg font-semibold break-words">{data.task.title}</h2>
          {data.task.description && (
            <p className="text-muted-foreground line-clamp-2 text-sm">{data.task.description}</p>
          )}
        </div>
        <label className="text-muted-foreground col-start-2 row-start-1 flex items-center gap-2 justify-self-end text-sm sm:col-auto sm:row-auto">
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
        <div className="flex gap-1 lg:hidden" role="tablist" aria-label={t("workflow")}>
          {(["nodes", "discussion", "deliverables"] as const).map((panel) => (
            <Button
              key={panel}
              role="tab"
              aria-selected={mobileView === panel}
              variant={mobileView === panel ? "secondary" : "ghost"}
              size="sm"
              onClick={() => {
                setMobileView(panel);
                setGraphOpen(false);
              }}
            >
              {t(panel)}
            </Button>
          ))}
        </div>
        {run && (
          <Button
            size="sm"
            variant={graphOpen ? "secondary" : "ghost"}
            onClick={() => setGraphOpen((value) => !value)}
          >
            {graphOpen ? t("discussion") : t("openRunGraph")}
          </Button>
        )}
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
          (graphOpen ? "hidden" : "grid") +
          " min-h-0 flex-1 gap-3 lg:grid-cols-[12rem_minmax(0,1fr)_16rem] 2xl:grid-cols-[14rem_minmax(0,1fr)_18rem]"
        }
      >
        <aside
          aria-label={t("nodes")}
          className={
            (graphOpen || mobileView !== "nodes" ? "hidden lg:flex" : "flex") +
            (graphOpen ? " lg:hidden" : "") +
            " min-h-0 min-w-0 flex-col gap-3 overflow-auto rounded-xl border p-3"
          }
        >
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t("nodes")}</h3>
            <select
              className="border-input bg-background min-h-10 w-full rounded-lg border px-2 text-sm"
              aria-label={t("selectRun")}
              disabled={!data.runs.length}
              value={run?.id ?? ""}
              onChange={(event) => setSelectedRun(event.target.value)}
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
            <TaskRunNodes
              runId={run.id}
              selectedNodeId={selectedNodeId}
              onNodeSelect={(nodeId) => setSelectedNode({ runId: run.id, nodeId })}
            />
          ) : (
            <p className="text-muted-foreground p-2 text-sm">{t("noRuns")}</p>
          )}
        </aside>
        <div
          hidden={graphOpen}
          inert={graphOpen}
          aria-hidden={graphOpen || undefined}
          className={
            (graphOpen || mobileView !== "discussion" ? "hidden lg:flex" : "flex") +
            (graphOpen ? " lg:hidden" : "") +
            " min-h-0 min-w-0 flex-col"
          }
        >
          {run && selectedNodeId && <SelectedNodeContext runId={run.id} nodeId={selectedNodeId} />}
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
          aria-label={t("deliverables")}
          className={
            (graphOpen || mobileView !== "deliverables" ? "hidden lg:flex" : "flex") +
            (graphOpen ? " lg:hidden" : "") +
            " min-h-0 min-w-0 flex-col gap-3 overflow-auto rounded-xl border p-3"
          }
        >
          <h3 className="text-sm font-semibold">{t("deliverables")}</h3>
          {run ? (
            <TaskDeliverySummary runId={run.id} onOpen={() => setDeliveryOpen(true)} />
          ) : (
            <p className="text-muted-foreground p-2 text-sm">{t("noDelivery")}</p>
          )}
        </aside>
      </div>
      {graphOpen && run && (
        <div className="min-h-[28rem] min-w-0 flex-1 overflow-hidden rounded-xl border">
          <ProjectNativeRunView
            runId={run.id}
            selectedNodeId={selectedNodeId}
            onNodeSelect={(nodeId) => setSelectedNode({ runId: run.id, nodeId })}
          />
        </div>
      )}
      <Sheet open={deliveryOpen} onOpenChange={setDeliveryOpen}>
        <SheetContent side="right" className="w-full max-w-[min(44rem,100vw)] p-0">
          <SheetHeader>
            <SheetTitle>{t("viewDelivery")}</SheetTitle>
            <SheetClose onClick={() => setDeliveryOpen(false)} />
          </SheetHeader>
          {run && (
            <ProjectNativeRunView
              runId={run.id}
              detailsOnly
              selectedNodeId={selectedNodeId}
              onNodeSelect={(nodeId) => setSelectedNode({ runId: run.id, nodeId })}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function TaskRunNodes({
  runId,
  selectedNodeId,
  onNodeSelect,
}: {
  runId: string;
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string) => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const { graph, nodes, isLoading, error, refetch } = useWorkflowRun(runId);
  if (error)
    return (
      <ErrorState
        description={getErrorMessage(error, errors)}
        cta={{ label: t("retry"), onClick: () => void refetch() }}
      />
    );
  if (isLoading || !graph) return <LoadingState variant="skeleton-list" rows={3} />;
  if (!graph.nodes.length)
    return <p className="text-muted-foreground p-2 text-sm">{t("nodeSelect")}</p>;
  return (
    <ol className="space-y-1" aria-label={t("nodes")}>
      {graph.nodes.map((node) => {
        const name = node.label?.trim() || node.definition_id;
        const row = lastNodeRun(nodes, node.id);
        return (
          <li key={node.id}>
            <button
              type="button"
              aria-current={selectedNodeId === node.id ? "step" : undefined}
              className="hover:bg-muted focus-visible:ring-ring w-full rounded-lg border px-2 py-2 text-left text-sm focus-visible:ring-2"
              onClick={() => onNodeSelect(node.id)}
            >
              <span className="block font-medium break-words">{name}</span>
              {row && <NodeRunStatusLabel status={row.status} />}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function lastNodeRun(rows: WorkflowNodeRunRead[], nodeId: string): WorkflowNodeRunRead | undefined {
  return rows.filter((row) => row.node_instance_id === nodeId).at(-1);
}

function SelectedNodeContext({ runId, nodeId }: { runId: string; nodeId: string }) {
  const t = useTranslations("projects.taskWorkspace");
  const { graph } = useWorkflowRun(runId);
  const node = graph?.nodes.find((item) => item.id === nodeId);
  if (!node) return null;
  return (
    <p className="text-muted-foreground mb-2 rounded-lg border px-3 py-2 text-xs">
      {t("nodeContext", { name: node.label?.trim() || node.definition_id })}
    </p>
  );
}

function TaskDeliverySummary({ runId, onOpen }: { runId: string; onOpen: () => void }) {
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const { run, files, isLoading, error, refetch } = useWorkflowRun(runId);
  if (error)
    return (
      <ErrorState
        description={getErrorMessage(error, errors)}
        cta={{ label: t("retry"), onClick: () => void refetch() }}
      />
    );
  if (isLoading || !run) return <LoadingState variant="skeleton-list" rows={2} />;
  return (
    <div className="space-y-3">
      <WorkflowRunStatusBadge status={run.status} />
      {run.output ? (
        <div className="max-h-40 overflow-hidden text-sm">
          <RunAnswer output={run.output} />
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">{t("noDelivery")}</p>
      )}
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.slice(0, 3).map((file) => (
            <li key={file.id} className="text-muted-foreground truncate text-xs">
              {file.filename ?? file.id}
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" size="sm" className="w-full" onClick={onOpen}>
        {t("viewDelivery")}
      </Button>
    </div>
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
