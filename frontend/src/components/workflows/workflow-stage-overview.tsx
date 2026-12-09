import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROUTES } from "@/lib/constants";
import type { WorkflowRead } from "@/lib/workflows/types";

const groups = [
  {
    title: "productApprovalWorkflows",
    stages: [
      ["01", "stageIntake"],
      ["02", "stagePlaytest"],
      ["03", "stageProjectLock"],
      ["04", "stageHandoff"],
    ],
  },
  {
    title: "productionStages",
    stages: [["05", "stageImplementation"]],
  },
] as const;

/** Pick the published workflow for each stage. A formal entry takes priority over a rehearsal. */
function publishedStages(workflows: WorkflowRead[]) {
  const stages = new Map<string, WorkflowRead>();
  for (const workflow of workflows) {
    if (!workflow.current_version_id || workflow.status === "archived") continue;
    if (workflow.tags.includes("internal-validation")) continue;
    const tag = workflow.tags.find((value) => /^product-stage-0[1-5]$/.test(value));
    if (!tag) continue;
    const number = tag.slice(-2);
    const prior = stages.get(number);
    if (!prior || (prior.tags.includes("rehearsal") && !workflow.tags.includes("rehearsal"))) {
      stages.set(number, workflow);
    }
  }
  return groups
    .map(({ title, stages: slots }) => ({
      title,
      entries: slots.flatMap(([number, label]) => {
        const workflow = stages.get(number);
        return workflow ? [{ number, label, workflow }] : [];
      }),
    }))
    .filter(({ entries }) => entries.length > 0);
}

export function WorkflowStageOverview({ workflows }: { workflows: WorkflowRead[] }) {
  const t = useTranslations("pages.workflows");
  const configured = publishedStages(workflows);
  if (!configured.length) return null;

  return (
    <section aria-labelledby="workflow-overview-title" className="space-y-2.5">
      <h2 id="workflow-overview-title" className="text-lg font-semibold">
        {t("stageOverview")}
      </h2>
      <div
        className={
          configured.length === 2
            ? "bg-border grid gap-px overflow-hidden rounded-xl border md:grid-cols-[minmax(0,4fr)_minmax(9.5rem,1fr)]"
            : "overflow-hidden rounded-xl border"
        }
      >
        {configured.map(({ title, entries }) => (
          <section key={title} aria-label={t(title)} className="bg-card flex min-w-0 flex-col">
            <h3 className="bg-muted/40 text-muted-foreground flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b px-4 py-2 text-xs font-medium sm:px-5">
              {t(title)}
              {entries.every(({ workflow }) => workflow.tags.includes("rehearsal")) && (
                <span>{t("stageRehearsal")}</span>
              )}
            </h3>
            <ol
              className={
                entries.length > 1
                  ? "grid flex-1 grid-cols-2 md:grid-cols-4"
                  : "flex flex-1 flex-col"
              }
            >
              {entries.map(({ number, label, workflow }) => (
                <li key={number} className="flex min-w-0 flex-1">
                  <Link
                    href={ROUTES.WORKFLOW_RUNS(workflow.id)}
                    title={workflow.name}
                    className="hover:bg-muted/60 focus-visible:ring-ring flex w-full min-w-0 items-baseline gap-2 px-4 py-3 text-sm focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset md:px-3 lg:px-5"
                  >
                    {/* i18n-exempt: a stage number identifies the workflow slot. */}
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {number}
                    </span>
                    <span className="font-medium break-words">{t(label)}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </section>
  );
}
