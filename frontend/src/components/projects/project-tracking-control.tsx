"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { ListChecks } from "lucide-react";
import { Button, DropdownMenuItem } from "@/components/ui";
import { useProjectTracking } from "@/hooks/use-project-tracking";
import { useChanged } from "@/hooks/use-changed";
import { usePermissions } from "@/hooks/use-permissions";
import { Perm } from "@/types/permissions";
import type { Project } from "@/types/projects";
import { ROUTES } from "@/lib/constants";
import { ProjectTrackingDialog } from "./project-tracking-dialog";

/**
 * The project's tracker: a link to its tracking agent once there is one, and
 * otherwise the way to set one up. The task board itself lives in the
 * project's Tasks tab.
 */
export function ProjectTrackingControl({
  project,
  children,
  onCreated,
}: {
  project: Project;
  children?: (menuItem: ReactNode) => ReactNode;
  onCreated?: () => void;
}) {
  const t = useTranslations("projects.tracking");
  const { can } = usePermissions();
  const { data, isLoading, error, refetch, create } = useProjectTracking(project.id);
  const [open, setOpen] = useState(false);
  const canCreate = can(Perm.agentsEdit) && can(Perm.agentsPublish) && can(Perm.tablesCreate);
  if (useChanged(canCreate) && !canCreate) setOpen(false);
  const hidden = !error && !data && !canCreate;
  if (hidden && !children) return null;
  const menuItem = hidden ? null : error ? (
    <DropdownMenuItem onSelect={() => void refetch()}>
      <ListChecks className="size-4" aria-hidden />
      {t("loadFailed")}
    </DropdownMenuItem>
  ) : data ? (
    <DropdownMenuItem asChild>
      <Link href={ROUTES.AGENT_DETAIL(data.agent_id)}>
        <ListChecks className="size-4" aria-hidden />
        {t("openTracker")}
      </Link>
    </DropdownMenuItem>
  ) : (
    <DropdownMenuItem
      disabled={isLoading}
      onSelect={() => setOpen(true)}
      data-tour="project-tracking-create"
    >
      <ListChecks className="size-4" aria-hidden />
      {t("title")}
    </DropdownMenuItem>
  );
  // The icon alone on a phone, where the label pushed "New chat" onto a second row.
  const label = "max-sm:sr-only";
  return (
    <>
      {children ? (
        children(menuItem)
      ) : (
        <span data-tour="project-tracking" className="inline-flex">
          {error ? (
            <Button variant="outline" onClick={() => void refetch()}>
              <ListChecks className="size-4" aria-hidden />
              <span className={label}>{t("loadFailed")}</span>
            </Button>
          ) : data ? (
            <Button variant="outline" asChild>
              <Link href={ROUTES.AGENT_DETAIL(data.agent_id)}>
                <ListChecks className="size-4" aria-hidden />
                <span className={label}>{t("openTracker")}</span>
              </Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={isLoading}
              onClick={() => setOpen(true)}
              data-tour="project-tracking-create"
            >
              <ListChecks className="size-4" aria-hidden />
              <span className={label}>{t("title")}</span>
            </Button>
          )}
        </span>
      )}
      {open && canCreate && (
        <ProjectTrackingDialog
          project={project}
          pending={create.isPending}
          onClose={() => setOpen(false)}
          onCreate={(input, onSuccess) =>
            create.mutate(input, {
              onSuccess: () => {
                onSuccess();
                onCreated?.();
              },
            })
          }
        />
      )}
    </>
  );
}
