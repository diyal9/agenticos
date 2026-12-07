"use client";

import Link from "next/link";
import { ArrowRight, Gamepad2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { usePermissions } from "@/hooks/use-permissions";
import { useRecentProjectFlows, useWorkflowProjectBindings } from "@/hooks/use-project-flow";
import {
  buildPlaytest,
  displayBuildVersion,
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
  const projectRows = rows.map((row) => (
    <div key={row.project_id} className="min-w-0 border-t first:border-t-0">
      <Link
        href={row.href}
        className="hover:bg-muted/50 focus-visible:ring-ring flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-3 py-2 text-sm focus-visible:ring-2"
      >
        <Gamepad2 className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 basis-36">
          <span className="font-medium break-words">{row.project_name}</span>
          <span
            className="text-muted-foreground ms-2 inline-block text-xs"
            title={row.build.version}
          >
            {!workflowId && row.workflow_name + " · "}
            {displayBuildVersion(row.build.version)}
          </span>
        </span>
        <span className="text-muted-foreground text-xs">
          {t(`h5.status.${row.preview.status}`)} ·{" "}
          {t(row.deviceDone ? "h5.deviceDone" : "h5.devicePending")}
        </span>
        <ArrowRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
      </Link>
      {workflowId && row.preview.note && (
        <details className="text-muted-foreground mx-3 ms-10 mb-2 text-xs">
          <summary className="w-fit cursor-pointer">{t("h5.result")}</summary>
          <p className="mt-1 max-w-prose break-words whitespace-pre-wrap">{row.preview.note}</p>
        </details>
      )}
    </div>
  ));
  return (
    <section aria-label={t("h5.workflowHeading")} className="bg-card shrink-0 rounded-lg border">
      {rows.length > 1 ? (
        <details>
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
            {t("h5.workflowHeading")} ({rows.length})
          </summary>
          <div className="max-h-48 overflow-auto border-t">{projectRows}</div>
        </details>
      ) : (
        projectRows
      )}
    </section>
  );
}
