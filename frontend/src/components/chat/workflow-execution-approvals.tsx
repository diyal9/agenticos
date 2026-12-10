"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import {
  StepApprovalRow,
  DecidedWorkflowApproval,
} from "@/components/runs/workflow-approvals-card";
import { useDecideWorkflowApproval } from "@/hooks/use-workflow-approvals";
import { getErrorMessage } from "@/lib/api-error";
import { qk } from "@/lib/query-keys";
import { listRunApprovals } from "@/lib/workflows/approvals-api";
import { isRunTerminal, type WorkflowRunStatus } from "@/lib/workflows/types";

/** Use the same server-filtered requests and mutation as Inbox and project results. */
export function WorkflowExecutionApprovals({
  runId,
  status,
}: {
  runId: string;
  status: WorkflowRunStatus;
}) {
  const t = useTranslations("chat.workflowRun");
  const errors = useTranslations("errors");
  const approvals = useQuery({
    queryKey: qk.workflows.runApprovals(runId),
    queryFn: () => listRunApprovals(runId),
    refetchInterval: isRunTerminal(status) ? false : 2000,
    retry: false,
  });
  const decide = useDecideWorkflowApproval();
  if (approvals.error)
    return (
      <div role="alert" className="space-y-2">
        <p className="text-destructive text-sm">{getErrorMessage(approvals.error, errors)}</p>
        <Button size="sm" variant="outline" onClick={() => void approvals.refetch()}>
          {t("retryRead")}
        </Button>
      </div>
    );
  if (!approvals.data?.items.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{t("executionDecisions")}</h3>
      {approvals.data.items.map((approval) =>
        approval.status === "pending" ? (
          <StepApprovalRow
            key={approval.id}
            className="rounded-lg border px-3"
            approval={approval}
            deciding={decide.isPending}
            onDecide={(approved, final, choice, note) =>
              decide.mutate({ id: approval.id, approved, final, choice, note })
            }
          />
        ) : (
          <DecidedWorkflowApproval key={approval.id} approval={approval} />
        ),
      )}
    </section>
  );
}
