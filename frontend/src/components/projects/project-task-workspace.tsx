"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowLeft, MoreHorizontal, PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui";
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
import type { TaskWorkflowRun } from "@/lib/project-task-api";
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
  const [panelTab, setPanelTab] = useState<"workflow" | "deliverables">("workflow");
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const [inspectorMode, setInspectorMode] = useState<"graph" | "delivery" | null>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const inspectorFromMobileSheet = useRef(false);
  const inspectorClose = useRef<HTMLButtonElement>(null);
  const mobilePanelToggle = useRef<HTMLButtonElement>(null);
  const desktopPanelToggle = useRef<HTMLButtonElement>(null);
  const [selectedNode, setSelectedNode] = useState<{ runId: string; nodeId: string } | null>(null);
  const [selectedRun, setSelectedRun] = useUrlState("taskRun");
  const closeInspector = () => {
    setInspectorMode(null);
    requestAnimationFrame(() => {
      const opener = inspectorOpener.current;
      const available =
        opener?.isConnected &&
        !opener.closest('[role="dialog"], [hidden], [inert], [aria-hidden="true"]');
      const fallback = inspectorFromMobileSheet.current
        ? mobilePanelToggle.current
        : desktopPanelToggle.current;
      (available ? opener : fallback)?.focus({ preventScroll: true });
    });
  };
  useEffect(() => {
    if (!inspectorMode) return;
    inspectorClose.current?.focus({ preventScroll: true });
    let pendingEscape = 0;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Browsers can flush microtasks between listeners. Wait one frame so a
      // nested inspector or menu can consume Escape before closing its host.
      cancelAnimationFrame(pendingEscape);
      pendingEscape = requestAnimationFrame(() => {
        if (!event.defaultPrevented) closeInspector();
      });
    };
    window.addEventListener("keydown", escape);
    return () => {
      cancelAnimationFrame(pendingEscape);
      window.removeEventListener("keydown", escape);
    };
  }, [inspectorMode]);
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
  const inspectorActive = inspectorMode !== null && Boolean(run);
  const openInspector = (mode: "graph" | "delivery", fromMobileSheet = false) => {
    inspectorOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inspectorFromMobileSheet.current = fromMobileSheet;
    setMobilePanelOpen(false);
    setInspectorMode(mode);
  };
  return (
    <section
      className="bg-background relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border"
      aria-label={data.task.title}
    >
      <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b px-2 py-1 sm:flex sm:min-h-12 sm:px-3 sm:py-0">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          aria-label={t("back")}
          className="col-start-1 row-start-1 shrink-0 max-sm:size-11 max-sm:px-0 sm:min-h-9"
        >
          <ArrowLeft className="size-4" aria-hidden />
          <span className="hidden sm:inline">{t("back")}</span>
        </Button>
        <h2
          className="col-start-2 row-start-1 min-w-0 flex-1 truncate text-sm font-semibold"
          title={data.task.title}
        >
          {data.task.title}
        </h2>
        <label className="text-muted-foreground col-span-2 col-start-2 row-start-2 flex shrink-0 items-center gap-2 justify-self-end text-sm sm:col-auto sm:row-auto">
          <span className="sr-only sm:not-sr-only">{t("status")}</span>
          <select
            className="bg-background border-input touch:min-h-11 min-h-9 max-w-32 rounded-lg border px-2 text-xs"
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
        <Button
          ref={desktopPanelToggle}
          variant="ghost"
          size="icon"
          className="hidden shrink-0 xl:inline-flex xl:size-9"
          aria-label={desktopPanelOpen ? t("hideWorkPanel") : t("showWorkPanel")}
          aria-expanded={desktopPanelOpen}
          onClick={() => setDesktopPanelOpen((value) => !value)}
        >
          {desktopPanelOpen ? (
            <PanelRightClose className="size-4" aria-hidden />
          ) : (
            <PanelRightOpen className="size-4" aria-hidden />
          )}
        </Button>
        <Button
          ref={mobilePanelToggle}
          variant="ghost"
          size="icon"
          className="col-start-1 row-start-2 size-11 shrink-0 xl:hidden"
          aria-label={mobilePanelOpen ? t("hideWorkPanel") : t("showWorkPanel")}
          aria-expanded={mobilePanelOpen}
          onClick={() => setMobilePanelOpen((value) => !value)}
        >
          {mobilePanelOpen ? (
            <PanelRightClose className="size-4" aria-hidden />
          ) : (
            <PanelRightOpen className="size-4" aria-hidden />
          )}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="col-start-3 row-start-1 shrink-0 max-sm:size-11 sm:size-9"
              aria-label={t("moreActions")}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-80">
            {data.source_conversation && (
              <DropdownMenuItem asChild>
                <Link
                  href={ROUTES.CHAT + "?id=" + encodeURIComponent(data.source_conversation.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("source")}
                </Link>
              </DropdownMenuItem>
            )}
            {data.source_conversation && <DropdownMenuSeparator />}
            {data.task.description && (
              <>
                <DropdownMenuLabel className="text-xs font-medium">
                  {taskLabels("description")}
                </DropdownMenuLabel>
                <p className="text-muted-foreground max-h-40 overflow-auto px-2.5 pb-2 text-xs break-words whitespace-pre-wrap">
                  {data.task.description}
                </p>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuLabel className="text-muted-foreground text-xs font-normal whitespace-normal">
              {t("completionHint")}
            </DropdownMenuLabel>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {workspace.update.error && (
        <ErrorState description={getErrorMessage(workspace.update.error, errors)} />
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div
          hidden={inspectorActive}
          inert={inspectorActive}
          aria-hidden={inspectorActive || undefined}
          className={(inspectorActive ? "hidden" : "flex") + " min-h-0 min-w-0 flex-1"}
        >
          <div
            hidden={mobilePanelOpen}
            inert={mobilePanelOpen}
            aria-hidden={mobilePanelOpen || undefined}
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            {run && selectedNodeId && (
              <SelectedNodeContext runId={run.id} nodeId={selectedNodeId} />
            )}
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
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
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
          {desktopPanelOpen && (
            <aside
              aria-label={t("showWorkPanel")}
              className="bg-muted/10 hidden min-h-0 w-72 shrink-0 flex-col border-l xl:flex"
            >
              <TaskWorkPanel
                taskId={taskId}
                revision={data.task.revision}
                runs={data.runs}
                run={run}
                canRun={data.can_run}
                selectedNodeId={selectedNodeId}
                onNodeSelect={(nodeId) => {
                  if (run) setSelectedNode({ runId: run.id, nodeId });
                }}
                onRunChange={setSelectedRun}
                panelTab={panelTab}
                onPanelTabChange={setPanelTab}
                onOpenGraph={() => openInspector("graph")}
                onOpenDelivery={() => openInspector("delivery")}
              />
            </aside>
          )}
        </div>
      </div>
      <Sheet open={mobilePanelOpen} onOpenChange={setMobilePanelOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-[min(24rem,100vw)] p-0"
          restoreFocus={!inspectorActive}
        >
          <SheetHeader>
            <SheetTitle>{t(panelTab)}</SheetTitle>
            <SheetClose onClick={() => setMobilePanelOpen(false)} />
          </SheetHeader>
          <TaskWorkPanel
            taskId={taskId}
            revision={data.task.revision}
            runs={data.runs}
            run={run}
            canRun={data.can_run}
            selectedNodeId={selectedNodeId}
            onNodeSelect={(nodeId) => {
              if (run) setSelectedNode({ runId: run.id, nodeId });
            }}
            onRunChange={setSelectedRun}
            panelTab={panelTab}
            onPanelTabChange={setPanelTab}
            onOpenGraph={() => openInspector("graph", true)}
            onOpenDelivery={() => openInspector("delivery", true)}
          />
        </SheetContent>
      </Sheet>
      {run && (
        <div
          role="region"
          aria-label={inspectorMode === "delivery" ? t("viewDelivery") : t("openRunGraph")}
          hidden={!inspectorActive}
          inert={!inspectorActive}
          aria-hidden={!inspectorActive || undefined}
          className={
            (inspectorActive ? "flex" : "hidden") +
            " bg-background absolute inset-0 z-20 min-h-0 flex-col"
          }
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
            <Button
              ref={inspectorClose}
              variant="ghost"
              size="sm"
              className="touch:min-h-11 h-9"
              onClick={closeInspector}
            >
              <ArrowLeft className="size-4" aria-hidden />
              {t("discussion")}
            </Button>
            <div className="flex gap-1" role="tablist" aria-label={t("workflow")}>
              <Button
                role="tab"
                aria-selected={inspectorMode === "graph"}
                size="sm"
                variant={inspectorMode === "graph" ? "secondary" : "ghost"}
                className="touch:min-h-11 h-9"
                onClick={() => setInspectorMode("graph")}
              >
                {t("openRunGraph")}
              </Button>
              <Button
                role="tab"
                aria-selected={inspectorMode === "delivery"}
                size="sm"
                variant={inspectorMode === "delivery" ? "secondary" : "ghost"}
                className="touch:min-h-11 h-9"
                onClick={() => setInspectorMode("delivery")}
              >
                {t("viewDelivery")}
              </Button>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <ProjectNativeRunView
              key={run.id}
              runId={run.id}
              detailsOnly={inspectorMode === "delivery"}
              graphActive={inspectorActive}
              selectedNodeId={selectedNodeId}
              onNodeSelect={(nodeId) => setSelectedNode({ runId: run.id, nodeId })}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function TaskWorkPanel({
  taskId,
  revision,
  runs,
  run,
  canRun,
  selectedNodeId,
  onNodeSelect,
  onRunChange,
  panelTab,
  onPanelTabChange,
  onOpenGraph,
  onOpenDelivery,
}: {
  taskId: string;
  revision: number;
  runs: TaskWorkflowRun[];
  run: TaskWorkflowRun | undefined;
  canRun: boolean;
  selectedNodeId: string | null;
  onNodeSelect: (nodeId: string) => void;
  onRunChange: (runId: string) => void;
  panelTab: "workflow" | "deliverables";
  onPanelTabChange: (tab: "workflow" | "deliverables") => void;
  onOpenGraph: () => void;
  onOpenDelivery: () => void;
}) {
  const t = useTranslations("projects.taskWorkspace");
  const format = useFormatter();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className="flex shrink-0 gap-4 border-b px-3"
        role="tablist"
        aria-label={t("showWorkPanel")}
      >
        {(["workflow", "deliverables"] as const).map((tab) => (
          <Button
            key={tab}
            role="tab"
            aria-selected={panelTab === tab}
            size="sm"
            variant="ghost"
            className={
              "touch:min-h-11 h-10 min-w-0 rounded-none border-b-2 px-1 text-sm focus-visible:ring-2 " +
              (panelTab === tab
                ? "border-foreground text-foreground font-medium"
                : "text-muted-foreground hover:text-foreground border-transparent")
            }
            onClick={() => onPanelTabChange(tab)}
          >
            {t(tab)}
          </Button>
        ))}
      </div>
      {panelTab === "workflow" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
          <select
            className="border-input bg-background touch:min-h-11 min-h-9 w-full rounded-lg border px-2 text-sm"
            aria-label={t("selectRun")}
            disabled={!runs.length}
            value={run?.id ?? ""}
            onChange={(event) => onRunChange(event.target.value)}
          >
            {!runs.length && <option value="">{t("noRuns")}</option>}
            {runs.map((item) => (
              <option key={item.id} value={item.id} title={item.id}>
                {item.workflow_name} ·{" "}
                {format.dateTime(new Date(item.created_at), {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-2">
            {canRun && (
              <TaskWorkflowLauncher taskId={taskId} revision={revision} onStarted={onRunChange} />
            )}
            {run && (
              <Button
                variant="outline"
                size="sm"
                onClick={onOpenGraph}
                className="touch:min-h-11 h-9"
              >
                {t("openRunGraph")}
              </Button>
            )}
          </div>
          {run ? (
            <TaskRunNodes
              runId={run.id}
              selectedNodeId={selectedNodeId}
              onNodeSelect={onNodeSelect}
            />
          ) : (
            <p className="text-muted-foreground p-2 text-sm">{t("noRuns")}</p>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {run ? (
            <TaskDeliverySummary runId={run.id} onOpen={onOpenDelivery} />
          ) : (
            <p className="text-muted-foreground p-2 text-sm">{t("noDelivery")}</p>
          )}
        </div>
      )}
    </div>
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
    <ol className="divide-border divide-y border-y" aria-label={t("nodes")}>
      {graph.nodes.map((node, index) => {
        const name = node.label?.trim() || node.definition_id;
        const row = lastNodeRun(nodes, node.id);
        return (
          <li key={node.id}>
            <button
              type="button"
              aria-current={selectedNodeId === node.id ? "step" : undefined}
              className={
                "hover:bg-muted/60 focus-visible:ring-ring touch:min-h-11 flex min-h-10 w-full items-start gap-2 border-l-2 px-2 py-2 text-left text-sm focus-visible:relative focus-visible:z-10 focus-visible:ring-2 " +
                (selectedNodeId === node.id
                  ? "bg-muted/50 border-foreground"
                  : "border-transparent")
              }
              onClick={() => onNodeSelect(node.id)}
            >
              <span className="text-muted-foreground w-5 shrink-0 text-xs tabular-nums">
                {index + 1}.
              </span>
              <span className="min-w-0 flex-1 font-medium break-words">{name}</span>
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
        <ul className="space-y-1 border-t pt-2">
          {files.slice(0, 3).map((file) => (
            <li key={file.id} className="text-muted-foreground truncate text-xs">
              {file.filename ?? file.id}
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" size="sm" className="touch:min-h-11 h-9 w-full" onClick={onOpen}>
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
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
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
