"use client";

import Link from "next/link";
import { useEffect } from "react";
import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { LoadingState } from "@/components/states";
import { Button } from "@/components/ui";
import { RunAnswer } from "@/components/workflows/runs/run-answer";
import { RunFiles } from "@/components/workflows/runs/run-files";
import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { WorkflowRunQuestions } from "@/components/workflows/runs/run-questions";
import { NodeRunStatusLabel, WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { getErrorMessage, parseErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { isRunTerminal } from "@/lib/workflows/types";
import { pythonCallOf, stepsTaken } from "@/lib/workflows/step-data";
import { ChatPanelHeader } from "./chat-side-panel";
import { ChatWorkspaceFrame } from "./chat-workspace-frame";
import { useRequiredChatWorkspace } from "./chat-workspace-context";
import { WorkflowExecutionApprovals } from "./workflow-execution-approvals";

/** The selected native run, read and acted on without leaving its conversation. */
export function WorkflowExecutionPanel({ contained = false }: { contained?: boolean }) {
  const workspace = useRequiredChatWorkspace();
  const t = useTranslations("chat.workflowRun");
  const open = workspace.activePanel === "workflow" && workspace.workflowRunId !== null;
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]'))
        return;
      workspace.close();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [open, workspace.close]);
  if (!open || workspace.workflowRunId === null) return null;
  return (
    <ChatWorkspaceFrame panel="workflow" contained={contained}>
      <ChatPanelHeader
        title={t("executionTitle")}
        icon={<ArrowUpRight className="size-4" />}
        closeLabel={t("closeExecution")}
        onClose={workspace.close}
      />
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4" data-workflow-execution>
        <WorkflowExecutionContent key={workspace.workflowRunId} runId={workspace.workflowRunId} />
      </div>
    </ChatWorkspaceFrame>
  );
}

function WorkflowExecutionContent({ runId }: { runId: string }) {
  const t = useTranslations("chat.workflowRun");
  const errors = useTranslations("errors");
  const { run, error, files, nodes, graph, refetch } = useWorkflowRun(runId);
  const steps = stepsTaken(nodes).filter((step) => pythonCallOf(step) === null);
  if (error)
    return (
      <div role="alert" className="space-y-3">
        <p className="text-destructive text-sm">{getErrorMessage(error, errors)}</p>
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t("retryRead")}
        </Button>
      </div>
    );
  if (!run) return <LoadingState variant="skeleton-list" rows={2} />;
  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <WorkflowRunStatusBadge status={run.status} />
          <Link
            className="inline-flex items-center gap-1 text-xs underline"
            href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}
          >
            {t("viewSteps")}
            <ArrowUpRight aria-hidden className="size-3" />
          </Link>
        </div>
        <p className="text-muted-foreground text-xs break-all">
          {t("executionId", { id: run.id })}
        </p>
        <RunHandoff runId={run.id} status={run.status} />
        {run.error && (
          <p role="alert" className="text-destructive text-sm">
            {parseErrorMessage({ error: run.error }, errors("unexpected"))}
          </p>
        )}
      </div>
      {!isRunTerminal(run.status) && <WorkflowRunQuestions runId={run.id} />}
      <WorkflowExecutionApprovals runId={run.id} status={run.status} />
      <section className="space-y-3">
        <h3 className="text-sm font-medium">{t("executionOutput")}</h3>
        {run.output ? (
          <RunAnswer output={run.output} />
        ) : (
          <p className="text-muted-foreground text-sm">{t("noExecutionOutput")}</p>
        )}
      </section>
      {files.length > 0 && <RunFiles runId={run.id} files={files} />}
      {steps.length > 0 && (
        <details className="space-y-2 text-sm">
          <summary className="cursor-pointer font-medium">{t("executionSteps")}</summary>
          <ol className="space-y-2">
            {steps.map((step) => {
              const label = graph?.nodes.find((node) => node.id === step.node_instance_id)?.label;
              return (
                <li key={step.id} className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-words">{label}</span>
                  <NodeRunStatusLabel status={step.status} />
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </>
  );
}
