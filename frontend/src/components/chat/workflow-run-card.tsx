"use client";

import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useProjectOfConversation } from "@/hooks/use-projects";
import { projectFlowApi } from "@/lib/project-flow-api";
import { milestoneHref } from "@/lib/project-flow-items";
import { qk } from "@/lib/query-keys";
import { useConversationStore } from "@/stores";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { WorkflowIcon as Workflow } from "@/components/icons/product-icons";
import { useTranslations } from "next-intl";

import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { WorkflowRunQuestions } from "@/components/workflows/runs/run-questions";
import { useWorkflowChatRun } from "@/hooks/use-workflow-questions";
import { listWorkflowRunNodes } from "@/lib/workflows/runs-api";
import { pythonCallOf, stepsTaken } from "@/lib/workflows/step-data";
import { isRunTerminal } from "@/lib/workflows/types";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { WorkflowRunStatus } from "@/lib/workflows/types";
import type { WorkflowRunPart } from "@/types";
import { useChatWorkspace } from "./chat-workspace-context";

/**
 * A workflow answering a chat turn: which workflow, how its run is going or
 * ended, and a way to its steps.
 *
 * The same card live and after a reload - live, the chat socket moves its
 * status; read back, the stored `workflow_run` entry carries where it ended.
 * The name is the one recorded when it answered. A live card also reads the
 * saved run so questions and later state survive a disconnected chat socket.
 */
export function WorkflowRunCard({
  run,
  resultHeader = false,
}: {
  run: WorkflowRunPart;
  resultHeader?: boolean;
}) {
  if (resultHeader && run.runId && run.status === "succeeded") {
    return <CompletedResultHeader run={run} runId={run.runId} />;
  }
  if (run.runId !== null && !isRunTerminal(run.status as WorkflowRunStatus)) {
    return <LiveWorkflowRunCard run={run} runId={run.runId} resultHeader={resultHeader} />;
  }
  return <WorkflowRunCardView run={run} />;
}

function CompletedResultHeader({ run, runId }: { run: WorkflowRunPart; runId: string }) {
  const t = useTranslations("chat.workflowRun");
  const conversationId = useConversationStore((state) => state.currentConversationId);
  const { data } = useQuery({
    queryKey: qk.workflows.runNodes(runId),
    queryFn: () => listWorkflowRunNodes(runId),
    staleTime: Infinity,
    refetchOnMount: "always",
  });
  const steps = data && stepsTaken(data.items).filter((row) => pythonCallOf(row) === null);
  return (
    <div
      data-workflow-result
      className="bg-background border-border sticky top-0 z-10 flex w-full flex-wrap items-center gap-x-3 gap-y-1 border-b py-2 text-sm"
    >
      <Workflow aria-hidden className="text-muted-foreground size-4 shrink-0" />
      <strong className="min-w-0 font-medium break-words">
        {run.workflowName ?? t("unnamed")}
      </strong>
      {steps?.length ? (
        <span className="text-muted-foreground text-xs tabular-nums">
          {t("stepsCompleted", {
            done: steps.filter((s) => s.status === "succeeded").length,
            count: steps.length,
          })}
        </span>
      ) : (
        <WorkflowRunStatusBadge status="succeeded" />
      )}
      {conversationId && <RunMilestoneLink conversationId={conversationId} runId={runId} />}
      <RunExecutionLink run={run} runId={runId} className="ml-auto" />
    </div>
  );
}

function LiveWorkflowRunCard({
  run,
  runId,
  resultHeader,
}: {
  run: WorkflowRunPart;
  runId: string;
  resultHeader: boolean;
}) {
  const workspace = useChatWorkspace();
  const { data } = useWorkflowChatRun(runId);
  const status = data?.status ?? run.status;
  const error = data?.error?.message ?? run.error;
  if (resultHeader && status === "succeeded")
    return <CompletedResultHeader run={run} runId={runId} />;
  return (
    <WorkflowRunCardView run={{ ...run, status, error }}>
      <RunHandoff runId={runId} status={status as WorkflowRunStatus} />
      {!workspace?.shared && !isRunTerminal(status as WorkflowRunStatus) && (
        <WorkflowRunQuestions runId={runId} />
      )}
    </WorkflowRunCardView>
  );
}

function RunMilestoneLink({ conversationId, runId }: { conversationId: string; runId: string }) {
  const t = useTranslations("projects.production.stages");
  const { data: project } = useProjectOfConversation(conversationId);
  const { data: binding } = useQuery({
    queryKey: qk.projects.milestoneWorkflow(project ?? "", "production"),
    queryFn: project ? () => projectFlowApi.milestoneWorkflow(project, "production") : skipToken,
    refetchOnMount: "always",
    enabled: Boolean(project),
  });
  if (!project || !binding?.run_ids.includes(runId)) return null;
  return (
    <Link
      className="underline-offset-2 hover:underline"
      href={
        milestoneHref(project, "production") + "&view=execution&run=" + encodeURIComponent(runId)
      }
    >
      {t("production")}
    </Link>
  );
}

function WorkflowRunCardView({ run, children }: { run: WorkflowRunPart; children?: ReactNode }) {
  const t = useTranslations("chat.workflowRun");
  const conversationId = useConversationStore((state) => state.currentConversationId);
  return (
    <div className="bg-card flex w-full max-w-md items-start gap-3 rounded-xl border p-3">
      <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
        <Workflow aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-muted-foreground flex items-center gap-2 text-xs">
          <span>{t("kind")}</span>
          {conversationId && run.runId && (
            <RunMilestoneLink conversationId={conversationId} runId={run.runId} />
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium">{run.workflowName ?? t("unnamed")}</p>
          <WorkflowRunStatusBadge status={run.status as WorkflowRunStatus} />
        </div>
        {children}
        {run.error && <p className="text-destructive text-xs">{run.error}</p>}
        {run.runId && <RunExecutionLink run={run} runId={run.runId} />}
      </div>
    </div>
  );
}

function RunExecutionLink({
  run,
  runId,
  className = "",
}: {
  run: WorkflowRunPart;
  runId: string;
  className?: string;
}) {
  const t = useTranslations("chat.workflowRun");
  const workspace = useChatWorkspace();
  const style = cn(
    "text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline",
    className,
  );
  if (workspace?.shared)
    return (
      <button
        type="button"
        className={style}
        onClick={(event) => workspace.showWorkflow(runId, event.currentTarget)}
        aria-pressed={workspace.activePanel === "workflow" && workspace.workflowRunId === runId}
      >
        {t("viewExecution")}
        <ArrowUpRight aria-hidden className="size-3" />
      </button>
    );
  return (
    <Link href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflowId, runId)} className={style}>
      {t("viewSteps")}
      <ArrowUpRight aria-hidden className="size-3" />
    </Link>
  );
}
