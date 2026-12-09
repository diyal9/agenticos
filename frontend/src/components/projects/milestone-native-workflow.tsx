"use client";

import { useState } from "react";
import { RunHandoff } from "@/components/workflows/runs/run-handoff";
import { WorkflowRunStatusBadge, NodeRunStatusLabel } from "@/components/workflows/runs/run-status";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@/components/ui";
import { LoadingState } from "@/components/states";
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
  buildSigned,
}: {
  binding: ReturnType<typeof useMilestoneWorkflow>;
  canStart: boolean;
  buildSigned: boolean;
  runId: string | null;
  selectRun: (id: string) => void;
}) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState("");
  const workflow = binding.query.data;
  if (!workflow) return null;
  const startForm = canStart && (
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
      {binding.start.error && <p role="alert">{getErrorMessage(binding.start.error, errors)}</p>}
    </form>
  );
  return (
    <section className="border-border space-y-3 rounded-xl border p-4">
      <h4 className="font-semibold">{workflow.name}</h4>
      <label className="block text-sm">
        {t("runs")}
        <select
          className="bg-background mt-1 w-full rounded border p-2"
          value={runId ?? ""}
          onChange={(event) => selectRun(event.target.value)}
        >
          {!workflow.run_ids.length && <option value="">{t("chooseRun")}</option>}
          {workflow.run_ids.map((id) => (
            <option key={id} value={id}>
              {id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      {runId && <MilestoneNativeRun runId={runId} buildSigned={buildSigned} />}
      {canStart &&
        (runId ? (
          <details>
            <summary className="text-muted-foreground cursor-pointer text-sm">{t("start")}</summary>
            {startForm}
          </details>
        ) : (
          startForm
        ))}
    </section>
  );
}

export function MilestoneNativeRun({
  runId,
  buildSigned,
}: {
  runId: string;
  buildSigned: boolean;
}) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const { run, nodes, error, graph } = useWorkflowRun(runId);
  if (error) return <p role="alert">{getErrorMessage(error, errors)}</p>;
  if (!run) return null;
  const problem = run.error;
  return (
    <div className="space-y-2 text-sm">
      <WorkflowRunStatusBadge status={run.status} />
      <RunHandoff runId={run.id} status={run.status} projectRun />
      {run.status === "waiting_approval" && (
        <p className="text-muted-foreground text-xs">
          {t(buildSigned ? "signedDuringApproval" : "buildGate")}
        </p>
      )}
      <Link
        className="text-muted-foreground text-xs underline underline-offset-2"
        href={ROUTES.WORKFLOW_RUN_DETAIL(run.workflow_id, run.id)}
      >
        {t("runDetails")}
      </Link>
      {problem && (
        <p role="alert">
          {problem.code}: {problem.message}
        </p>
      )}
      <details>
        <summary className="text-muted-foreground cursor-pointer">{t("steps")}</summary>
        <ol className="space-y-1">
          {nodes
            .filter((node) => node.status !== "skipped")
            .map((node) => (
              <li key={node.id}>
                {graph?.nodes.find((item) => item.id === node.node_instance_id)?.label ??
                  node.node_instance_id}
                {" · "}
                <NodeRunStatusLabel status={node.status} />
              </li>
            ))}
        </ol>
      </details>
    </div>
  );
}

export function MilestoneNativeResults({
  runId,
  back,
  requireNote = false,
}: {
  runId: string;
  back?: () => void;
  requireNote?: boolean;
}) {
  const t = useTranslations("projects.production.nativeWorkflow");
  const errors = useTranslations("errors");
  const { run, files, nodes, graph, error } = useWorkflowRun(runId);
  const { can } = usePermissions();
  const approvals = useQuery({
    queryKey: qk.workflows.runApprovals(runId),
    queryFn: () => listRunApprovals(runId),
    enabled: can("approvals:decide"),
    refetchInterval: 5000,
  });
  const decide = useDecideWorkflowApproval();
  const pending = approvals.data?.items.filter((approval) => approval.status === "pending") ?? [];
  const decided = approvals.data?.items.filter((approval) => approval.status !== "pending") ?? [];
  const playtest = nodes.find(
    (node) => typeof node.output?.url === "string" && node.output.url.startsWith("/game-playtest?"),
  )?.output?.url;
  return (
    <section className="space-y-3">
      {back && (
        <Button variant="outline" size="sm" onClick={back}>
          {t("backToMilestone")}
        </Button>
      )}
      {error ? (
        <p role="alert">{getErrorMessage(error, errors)}</p>
      ) : !run ? (
        <LoadingState variant="skeleton-list" rows={2} />
      ) : (
        <>
          {typeof playtest === "string" && (
            <Button asChild variant="outline" size="sm">
              <Link href={playtest}>{t("playCandidate")}</Link>
            </Button>
          )}
          {pending.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">{t("approvals")}</h4>
              {pending.map((approval) => (
                <StepApprovalRow
                  key={approval.id}
                  approval={approval}
                  deciding={decide.isPending}
                  requireNote={requireNote}
                  onDecide={(approved, final, choice, note) =>
                    decide.mutate({ id: approval.id, approved, final, choice, note })
                  }
                />
              ))}
            </div>
          )}
          <p className="text-muted-foreground text-xs break-all">{runId}</p>
          <h4 className="text-sm font-semibold">{t("output")}</h4>
          {run.output ? (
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
          {approvals.error && <p role="alert">{getErrorMessage(approvals.error, errors)}</p>}
          {approvals.data?.items.length === 0 && (
            <p className="text-muted-foreground text-sm">{t("noApprovals")}</p>
          )}
          {decided.map((approval) => (
            <DecidedWorkflowApproval key={approval.id} approval={approval} />
          ))}
        </>
      )}
    </section>
  );
}
