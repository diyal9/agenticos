"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@/components/ui";
import {
  DecidedWorkflowApproval,
  StepApprovalRow,
} from "@/components/runs/workflow-approvals-card";
import { usePermissions } from "@/hooks/use-permissions";
import type { useMilestoneWorkflow } from "@/hooks/use-project-flow";
import { useDecideWorkflowApproval } from "@/hooks/use-workflow-approvals";
import { useWorkflowRun } from "@/hooks/use-workflow-runs";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { qk } from "@/lib/query-keys";
import { listRunApprovals } from "@/lib/workflows/approvals-api";
import { downloadWorkflowRunFile } from "@/lib/workflows/runs-api";

export function MilestoneNativeWorkflow({
  binding,
  canStart,
  runId,
  selectRun,
}: {
  binding: ReturnType<typeof useMilestoneWorkflow>;
  canStart: boolean;
  runId: string | null;
  selectRun: (id: string) => void;
}) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState("");
  const workflow = binding.query.data;
  if (!workflow) return null;
  return (
    <section className="border-border space-y-3 rounded-xl border p-4">
      <h4 className="font-semibold">{workflow.name}</h4>
      {canStart && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            binding.start.mutate(
              { brief: brief.trim(), reference },
              {
                onSuccess: (run) => selectRun(run.id),
              },
            );
          }}
        >
          <label className="block text-sm">
            {t("brief")}
            <Textarea
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              maxLength={8000}
              required
            />
          </label>
          <label className="block text-sm">
            {t("reference")}
            <Textarea
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              maxLength={24000}
            />
          </label>
          <Button type="submit" size="sm" disabled={binding.start.isPending || !brief.trim()}>
            {t("start")}
          </Button>
          {binding.start.error && (
            <p role="alert">{getErrorMessage(binding.start.error, errors)}</p>
          )}
        </form>
      )}
      <label className="block text-sm">
        {t("runs")}
        <select
          className="bg-background mt-1 w-full rounded border p-2"
          value={runId ?? ""}
          onChange={(event) => selectRun(event.target.value)}
        >
          <option value="">{t("chooseRun")}</option>
          {workflow.run_ids.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      </label>
      {runId && <MilestoneNativeRun runId={runId} />}
    </section>
  );
}

function MilestoneNativeRun({ runId }: { runId: string }) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const { run, nodes, error, graph } = useWorkflowRun(runId);
  if (error) return <p role="alert">{getErrorMessage(error, errors)}</p>;
  if (!run) return null;
  return (
    <div className="space-y-2 text-sm">
      <Link className="underline" href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}>
        {t("runDetails")}
      </Link>
      <p>{t("status", { status: run.status })}</p>
      {run.error && <p role="alert">{run.error.message}</p>}
      <ol className="space-y-1">
        {nodes
          .filter((node) => node.status !== "skipped")
          .map((node) => (
            <li key={node.id}>
              {graph?.nodes.find((item) => item.id === node.node_instance_id)?.label ??
                node.node_instance_id}
              {" · "}
              {node.status}
            </li>
          ))}
      </ol>
    </div>
  );
}

export function MilestoneNativeResults({ runId, back }: { runId: string; back: () => void }) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const { run, files, nodes, graph } = useWorkflowRun(runId);
  const { can } = usePermissions();
  const approvals = useQuery({
    queryKey: qk.workflows.runApprovals(runId),
    queryFn: () => listRunApprovals(runId),
    enabled: can("approvals:decide"),
    refetchInterval: 5000,
  });
  const decide = useDecideWorkflowApproval();
  return (
    <section className="space-y-3">
      <Button variant="outline" size="sm" onClick={back}>
        {t("backToMilestone")}
      </Button>
      <p className="text-muted-foreground text-xs break-all">{runId}</p>
      <h4 className="text-sm font-semibold">{t("output")}</h4>
      {run?.output ? (
        <pre className="max-h-72 overflow-auto text-xs break-words whitespace-pre-wrap">
          {JSON.stringify(run.output, null, 2)}
        </pre>
      ) : (
        <p className="text-muted-foreground text-sm">{t("noOutput")}</p>
      )}
      {files.map((file) => (
        <Button
          key={file.id}
          variant="link"
          onClick={() => void downloadWorkflowRunFile(runId, file)}
        >
          {file.filename ?? file.id}
        </Button>
      ))}
      {nodes
        .filter((node) => node.output && !node.approval)
        .map((node) => (
          <details key={node.id} className="text-sm">
            <summary className="cursor-pointer">
              {graph?.nodes.find((item) => item.id === node.node_instance_id)?.label ??
                node.node_instance_id}
            </summary>
            <pre className="max-h-64 overflow-auto text-xs break-words whitespace-pre-wrap">
              {JSON.stringify(node.output, null, 2)}
            </pre>
          </details>
        ))}
      <h4 className="text-sm font-semibold">{t("approvals")}</h4>
      {approvals.error && <p role="alert">{getErrorMessage(approvals.error, errors)}</p>}
      {approvals.data?.items.length === 0 && (
        <p className="text-muted-foreground text-sm">{t("noApprovals")}</p>
      )}
      {approvals.data?.items.map((approval) =>
        approval.status === "pending" ? (
          <StepApprovalRow
            key={approval.id}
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
