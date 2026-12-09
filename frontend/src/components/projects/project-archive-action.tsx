"use client";

import { Archive, ArchiveRestore } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { useProjectArchive } from "@/hooks/use-projects";
import type { Project } from "@/types/projects";

export function ProjectArchiveAction({
  project,
  onSuccess,
}: {
  project: Project;
  onSuccess?: () => void;
}) {
  const t = useTranslations("projects.archive");
  const update = useProjectArchive(project.id, onSuccess);
  const archived = Boolean(project.archived_at);
  const Icon = archived ? ArchiveRestore : Archive;
  return (
    <div className="border-t px-4 py-2">
      <Button
        variant="ghost"
        size="sm"
        aria-label={
          archived
            ? t("restoreLabel", { name: project.name })
            : t("archiveLabel", { name: project.name })
        }
        disabled={update.isPending}
        onClick={() => update.mutate(!archived)}
      >
        <Icon aria-hidden />
        {archived ? t("restore") : t("archive")}
      </Button>
    </div>
  );
}
