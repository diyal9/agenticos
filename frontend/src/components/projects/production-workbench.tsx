"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { ProjectChats } from "@/components/projects/project-chats";
import { Button } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import type { Project } from "@/types/projects";

const STAGES = ["idea", "brief", "style", "prototype", "review", "production", "device"] as const;
type Stage = (typeof STAGES)[number];

export function ProductionWorkbench({ project }: { project: Project }) {
  const t = useTranslations("projects.production");
  const [selected, setSelected] = useState<Stage>("prototype");

  return (
    <div className="grid min-h-0 flex-1 gap-3 overflow-auto lg:grid-cols-[14rem_minmax(0,1fr)_17rem] lg:overflow-hidden">
      <nav aria-label={t("flow")} className="bg-card rounded-xl border p-3 lg:overflow-auto">
        <h2 className="px-2 pb-3 text-sm font-semibold">{t("flow")}</h2>
        <ol className="space-y-1">
          {STAGES.map((stage, index) => (
            <li key={stage}>
              <button
                type="button"
                aria-current={selected === stage ? "step" : undefined}
                onClick={() => setSelected(stage)}
                className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  selected === stage
                    ? "bg-primary/10 text-foreground font-medium"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`}
              >
                <span className="mr-2 tabular-nums">{index + 1}.</span>
                {t(`stages.${stage}`)}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section aria-label={t("discussion")} className="min-h-72 lg:overflow-auto">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">{t(`stages.${selected}`)}</h2>
            <p className="text-muted-foreground text-sm">{t(`guidance.${selected}`)}</p>
          </div>
          {project.can_use && (
            <Button asChild size="sm">
              <Link href={ROUTES.PROJECT_CHAT(project.id)}>{t("discuss")}</Link>
            </Button>
          )}
        </div>
        <ProjectChats project={project} />
      </section>

      <aside
        aria-label={t("deliverables")}
        className="bg-card rounded-xl border p-4 lg:overflow-auto"
      >
        <h2 className="font-semibold">{t("deliverables")}</h2>
        <p className="text-muted-foreground mt-1 text-sm">{t("previewNote")}</p>
        <ul className="mt-4 space-y-3 text-sm">
          <li>{t(`outputs.${selected}.first`)}</li>
          <li>{t(`outputs.${selected}.second`)}</li>
        </ul>
        <div className="mt-5 flex flex-col gap-2 border-t pt-4">
          <Button asChild variant="outline" size="sm">
            <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=files`}>{t("openFiles")}</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=apps`}>{t("openApps")}</Link>
          </Button>
        </div>
      </aside>
    </div>
  );
}
