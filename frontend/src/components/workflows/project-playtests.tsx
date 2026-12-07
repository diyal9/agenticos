"use client";

import Link from "next/link";
import { ArrowRight, Gamepad2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePermissions } from "@/hooks/use-permissions";
import { useRecentProjectFlows, useWorkflowProjectBindings } from "@/hooks/use-project-flow";
import {
  buildPlaytest,
  milestoneHref,
  signedWorkbenchBuild,
  statusFor,
} from "@/lib/project-flow-items";
import { Perm } from "@/types/permissions";

export function ProjectPlaytests({
  workflowId,
  projectId,
  search,
}: {
  workflowId?: string;
  projectId?: string | null;
  search?: string | null;
}) {
  const t = useTranslations("projects.production");
  const { can } = usePermissions();
  const visible = can(Perm.projectsView);
  const bindings = useWorkflowProjectBindings(visible);
  const matches = (visible ? (bindings.data ?? []) : []).filter(
    (row) =>
      (!workflowId || row.workflow_id === workflowId) &&
      (!projectId || row.project_id === projectId),
  );
  const flows = useRecentProjectFlows(matches.map((row) => row.project_id));
  const rows = matches.flatMap((row, i) => {
    const nodes = flows[i]?.data?.nodes ?? [];
    const device = nodes.find((n) => n.key === "device");
    const build = signedWorkbenchBuild(nodes.find((n) => n.key === "production"));
    const preview = device && build && buildPlaytest(device, build);
    if (!device || !build?.external_task_id || !preview) return [];
    if (
      search &&
      ![row.project_name, row.workflow_name, build.version, preview.preview.version]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    )
      return [];
    return [
      {
        ...row,
        build,
        preview,
        deviceDone: statusFor(device, nodes) === "accepted",
        href:
          milestoneHref(row.project_id, "device", preview.preview.id) +
          "&build=" +
          encodeURIComponent(build.external_task_id),
      },
    ];
  });
  if (!rows.length) return null;
  return (
    <section aria-label={t("h5.workflowHeading")} className="shrink-0 space-y-1">
      <h2 className="text-muted-foreground text-xs font-medium">{t("h5.workflowHeading")}</h2>
      {rows.map((row) => (
        <Link
          key={row.project_id}
          href={row.href}
          className="bg-card hover:bg-muted/50 flex items-center gap-3 rounded-lg border px-3 py-2.5"
        >
          <Gamepad2 className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            <strong className="block truncate text-sm font-medium">{row.project_name}</strong>
            <span className="text-muted-foreground block truncate text-xs">
              {!workflowId && row.workflow_name + " · "}
              {row.build.version}
            </span>
            {workflowId && row.preview.note && (
              <span className="mt-1 block truncate text-xs" title={row.preview.note}>
                {row.preview.note}
              </span>
            )}
          </span>
          <span className="text-right text-xs">
            {t(`h5.status.${row.preview.status}`)}
            <br />
            <span className="text-muted-foreground">
              {t(row.deviceDone ? "h5.deviceDone" : "h5.devicePending")}
            </span>
          </span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
      ))}
    </section>
  );
}
