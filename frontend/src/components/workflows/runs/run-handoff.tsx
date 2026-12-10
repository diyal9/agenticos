"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { qk } from "@/lib/query-keys";
import { getWorkflowRunGraph, listWorkflowRunNodes } from "@/lib/workflows/runs-api";
import { isRunTerminal, type WorkflowRunStatus } from "@/lib/workflows/types";

/** Read the run's frozen graph and actual step requests in both views. */
export function RunHandoff({
  runId,
  status,
  projectRun = false,
  compact = false,
}: {
  runId: string;
  status: WorkflowRunStatus;
  projectRun?: boolean;
  compact?: boolean;
}) {
  const t = useTranslations("chat.workflowRun");
  const locale = useLocale();
  const live = !isRunTerminal(status);
  const graph = useQuery({
    queryKey: qk.workflows.runGraph(runId),
    queryFn: () => getWorkflowRunGraph(runId),
    staleTime: Infinity,
    enabled: live,
  });
  const nodes = useQuery({
    queryKey: qk.workflows.runNodes(runId),
    queryFn: () => listWorkflowRunNodes(runId),
    enabled: live,
    refetchInterval: live ? 2000 : false,
  });
  if (!live) return null;
  const active =
    nodes.data?.items.filter((n) => ["running", "waiting", "needs_attention"].includes(n.status)) ??
    [];
  if (compact) {
    const definition = graph.data?.nodes.find((node) => node.id === active[0]?.node_instance_id);
    return definition ? (
      <span className="text-muted-foreground line-clamp-2 text-xs">
        {definition.label || definition.definition_id}
      </span>
    ) : null;
  }
  return (
    <div className="space-y-1 text-xs">
      {active.map((step) => {
        const definition = graph.data?.nodes.find((n) => n.id === step.node_instance_id);
        if (!definition) return null;
        const assignees = step.approval?.pending_assignees ?? [];
        const handler =
          step.approval?.status === "pending"
            ? assignees.join(locale === "zh" ? "、" : ", ") || t("approver")
            : step.status === "needs_attention"
              ? t("operator")
              : step.waiting_reason === "user_input" || status === "waiting_for_user"
                ? t("respondent")
                : step.status === "running"
                  ? t("automatic")
                  : null;
        if (projectRun && handler && step.approval?.status === "pending") {
          return (
            <p key={step.id}>
              {t("runAwaitingDecision", {
                owner: handler,
                step: definition.label || definition.definition_id,
              })}
            </p>
          );
        }
        return (
          <div key={step.id}>
            <p>{t("currentStep", { step: definition.label || definition.definition_id })}</p>
            {handler && (
              <p className="text-muted-foreground">{t("nextOwner", { owner: handler })}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}
