import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import type { ExecutionView } from "@/lib/project-flow-api";
import { cn } from "@/lib/utils";

type MilestoneOwner = "self" | "owner" | null;

export function MilestoneExecutionRun({
  run,
  workbench,
  current,
  playableVersion,
  milestoneOwner,
  onViewOutput,
  onViewRun,
  signoff,
}: {
  run: ExecutionView;
  workbench: boolean;
  current: boolean;
  playableVersion?: string;
  milestoneOwner: MilestoneOwner;
  onViewOutput?: (taskId: string) => void;
  onViewRun?: () => void;
  signoff?: { version: string; onSignoff: () => void; pending: boolean; handoff?: string };
}) {
  const t = useTranslations("projects.production.execution");
  const format = useFormatter();
  const statusLabel = (status: string) =>
    t.has(`states.${status}`) ? t(`states.${status}`) : status;
  const stepLabel = (title: string) => (t.has(`stages.${title}`) ? t(`stages.${title}`) : title);
  const attention = run.attention ?? [];
  const attentionIds = new Set(attention.map(({ step_id }) => step_id));
  const stepTitles = new Map(run.steps.map(({ id, title }) => [id, stepLabel(title)]));
  const runStatus = attention.some(({ kind }) => kind === "approval")
    ? "awaiting_approval"
    : run.build_receipt
      ? "completed"
      : run.status;
  let next: string[] = [];
  if (workbench && run.status !== "unavailable") {
    if (attention.length) {
      next = attention.map(({ step_id, kind }) =>
        t(`next.${kind}`, { step: stepTitles.get(step_id) ?? step_id }),
      );
    } else if (run.build_receipt && current && milestoneOwner && !signoff) {
      next = [t(`next.${milestoneOwner}`)];
    } else if (
      ["completed", "finished"].includes(run.status) &&
      run.prototype_sha256 &&
      !run.build_receipt
    ) {
      next = [t("next.receipt")];
    } else if (run.status === "failed" || run.status === "parked") {
      next = [t("next.operator")];
    }
  }
  const steps = (
    <ol aria-label={t("steps")} className="divide-border mt-2 divide-y text-sm">
      {run.steps.map((step) => {
        const active = attentionIds.has(step.id) || step.status === "running";
        return (
          <li
            key={step.id}
            className={cn("flex items-start justify-between gap-3 py-2", active && "font-semibold")}
          >
            <span className="min-w-0 break-words">{stepLabel(step.title)}</span>
            <span className={cn("shrink-0 text-xs", !active && "text-muted-foreground")}>
              {statusLabel(step.status)}
            </span>
          </li>
        );
      })}
    </ol>
  );

  return (
    <details open={current ? true : undefined} className="border-border rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {run.objective}{" "}
        <span className="text-muted-foreground ms-1 text-xs font-normal">
          {statusLabel(runStatus)}
        </span>
      </summary>
      {playableVersion && (
        <p className="mt-2 text-xs">{t("handoffPlayable", { version: playableVersion })}</p>
      )}
      {next.length > 0 && (
        <div
          role={current ? "status" : undefined}
          className="bg-muted/60 mt-3 rounded px-3 py-2 text-sm"
        >
          <h5 className="font-semibold">{t("next.title")}</h5>
          {next.map((line) => (
            <p key={line} className="text-muted-foreground mt-0.5">
              {line}
            </p>
          ))}
        </div>
      )}
      {run.build_receipt && (
        <div
          className={cn(
            "mt-3 space-y-2",
            signoff ? "bg-muted rounded-md p-3" : "border-border border-t pt-3",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 grow basis-40">
              <h5 className="text-sm font-semibold">{t("buildReceipt")}</h5>
              {signoff && (
                <p className="mt-0.5 text-sm font-medium break-words">{signoff.version}</p>
              )}
              <p className="text-muted-foreground mt-0.5 text-xs">{t("verifiedPlayable")}</p>
              {signoff?.handoff && (
                <p className="text-muted-foreground mt-1 text-xs">{signoff.handoff}</p>
              )}
            </div>
            {signoff && (
              <Button
                size="sm"
                className="h-auto min-h-8 whitespace-normal"
                disabled={signoff.pending}
                onClick={signoff.onSignoff}
              >
                {t(signoff.pending ? "signingBuild" : "signBuild")}
              </Button>
            )}
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer">{t("receiptDetails")}</summary>
            <p className="mt-1 break-all">
              {t("prototypeDigest", { hash: run.build_receipt.prototype_sha256 })}
            </p>
            <p className="break-all">
              {t("buildDigest", { hash: run.build_receipt.build_sha256 })}
            </p>
          </details>
        </div>
      )}
      {run.steps.length > 0 &&
        (run.build_receipt ? (
          <details className="border-border mt-3 border-t pt-2">
            <summary className="text-muted-foreground cursor-pointer text-xs">{t("steps")}</summary>
            {steps}
          </details>
        ) : (
          steps
        ))}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        {onViewRun && (
          <Button size="sm" variant="link" className="h-auto p-0" onClick={onViewRun}>
            {t("viewRunDeliverables")}
          </Button>
        )}
        {onViewOutput && (
          <Button
            size="sm"
            variant="link"
            className="h-auto p-0"
            onClick={() => onViewOutput(run.external_id)}
          >
            {t("viewOutput")}
          </Button>
        )}
        {run.url && (
          <a className="underline" href={run.url} target="_blank" rel="noreferrer">
            {t(workbench ? "openWorkbench" : "open")}
          </a>
        )}
        {run.checked_at && (
          <span className="text-muted-foreground">
            {t("checked", {
              time: format.dateTime(new Date(run.checked_at), { timeStyle: "medium" }),
            })}
          </span>
        )}
      </div>
    </details>
  );
}
