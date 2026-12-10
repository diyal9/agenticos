"use client";

import { ResourceIcon } from "@/components/ui/resource-icon";

import Link from "next/link";
import { useState } from "react";
import {
  Activity,
  Archive,
  ArchiveRestore,
  Building2,
  Copy,
  Library,
  Lock,
  MoreHorizontal,
  Play,
  Trash2,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { WorkflowRead } from "@/lib/workflows/types";

const VISIBILITY_ICON = { org: Building2, team: Users, private: Lock } as const;
const ACTION_CLASS =
  "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring inline-flex size-8 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 touch:size-11";

/**
 * The workflow name opens its definition. Actions stay outside the link.
 */
export function WorkflowCard({
  workflow,
  canCreate,
  canEdit,
  canRunLive = false,
  busy,
  onDuplicate,
  onArchive,
  onRestore,
  onDelete,
  onSaveTemplate,
}: {
  workflow: WorkflowRead;
  canCreate: boolean;
  /** Whether the member's role edits workflows: the menu to archive, restore or delete. */
  canEdit: boolean;
  canRunLive?: boolean;
  busy?: boolean;
  onDuplicate: () => void;
  onArchive: () => void;
  onRestore: () => void;
  /** Resolves once deleted; a refusal rejects, and the card stays. */
  onDelete: () => Promise<unknown>;
  onSaveTemplate?: () => void;
}) {
  const t = useTranslations("pages.workflows");
  const tc = useTranslations("common");
  const [deleting, setDeleting] = useState(false);
  const archived = workflow.status === "archived";
  const live = workflow.current_version_id !== null;
  const visibility = (
    workflow.visibility in VISIBILITY_ICON ? workflow.visibility : "private"
  ) as keyof typeof VISIBILITY_ICON;
  const VisibilityIcon = VISIBILITY_ICON[visibility];

  return (
    <div>
      <article
        className={cn(
          "hover:bg-muted/40 grid min-w-0 gap-x-5 gap-y-2 px-3 py-3 transition-colors sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:px-4",
          busy && "pointer-events-none opacity-50",
        )}
      >
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2.5">
          <ResourceIcon
            kind="workflow"
            icon={workflow.icon}
            className="mt-0.5 size-8 rounded-md sm:size-8"
          />
          <div className="min-w-0 space-y-1">
            <h3 className="text-foreground text-sm font-semibold break-words">
              <Link
                href={ROUTES.WORKFLOW_DETAIL(workflow.id)}
                className="focus-visible:ring-ring rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
                aria-label={tc("openNamed", { name: workflow.name })}
              >
                {workflow.name}
              </Link>
            </h3>
            {workflow.description && (
              <p className="text-muted-foreground line-clamp-2 text-sm break-words">
                {workflow.description}
              </p>
            )}
            <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    archived ? "bg-muted-foreground/50" : live ? "bg-success" : "bg-warning",
                  )}
                />
                {archived ? t("statusArchived") : live ? t("statusLive") : t("statusDraft")}
              </span>
              <span
                role="img"
                aria-label={t(`visibility.${visibility}`)}
                className="inline-flex items-center gap-1"
              >
                <VisibilityIcon className="size-3 shrink-0" aria-hidden />
                <span>{t(`visibility.${visibility}`)}</span>
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1">
          {canRunLive && (
            <Button asChild size="sm" variant="outline" className="touch:min-h-11 gap-1.5">
              <Link
                href={`${ROUTES.WORKFLOW_RUNS(workflow.id)}?start=published`}
                aria-label={t("runPublishedNamed", { name: workflow.name })}
              >
                <Play className="size-3.5" aria-hidden />
                {t("runPublished")}
              </Link>
            </Button>
          )}
          <CardAction
            href={ROUTES.WORKFLOW_RUNS(workflow.id)}
            label={t("runsFor", { name: workflow.name })}
            icon={Activity}
          />

          {canCreate && (
            <button
              type="button"
              disabled={busy}
              aria-label={t("duplicateWorkflow", { name: workflow.name })}
              title={t("duplicateWorkflow", { name: workflow.name })}
              onClick={onDuplicate}
              className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring touch:min-h-11 touch:min-w-11 inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-2 text-xs transition-colors outline-none focus-visible:ring-2"
            >
              <Copy className="size-3.5" aria-hidden />
              <span className="max-lg:sr-only">{t("copyDraft")}</span>
            </button>
          )}
          {canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t("moreFor", { name: workflow.name })}
                className={ACTION_CLASS}
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canCreate && live && !archived && onSaveTemplate && (
                  <DropdownMenuItem onSelect={onSaveTemplate}>
                    <Library className="h-4 w-4" /> {t("teamTemplates.saveTitle")}
                  </DropdownMenuItem>
                )}
                {archived ? (
                  <>
                    <DropdownMenuItem onSelect={onRestore}>
                      <ArchiveRestore className="h-4 w-4" /> {t("restore")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className="text-destructive"
                      onSelect={() => setDeleting(true)}
                    >
                      <Trash2 className="h-4 w-4" /> {t("delete")}
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem onSelect={onArchive}>
                    <Archive className="h-4 w-4" /> {t("archive")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </article>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("deleteTitle", { name: workflow.name })}
        description={t("deleteDescription")}
        confirmLabel={t("delete")}
        destructive
        onConfirm={() =>
          onDelete().then(
            () => setDeleting(false),
            () => setDeleting(false),
          )
        }
      />
    </div>
  );
}

function CardAction({
  href,
  label,
  icon: Icon,
}: {
  href: string;
  label: string;
  icon: typeof Activity;
}) {
  return (
    <Link href={href} aria-label={label} title={label} className={ACTION_CLASS}>
      <Icon className="size-4" aria-hidden />
    </Link>
  );
}
