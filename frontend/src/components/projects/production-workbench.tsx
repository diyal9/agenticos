"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CheckCircle2, Circle, LockKeyhole, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui";
import { useProjectFlow } from "@/hooks/use-project-flow";
import { ROUTES } from "@/lib/constants";
import { LiveProductionWorkbench } from "@/components/projects/live-production-workbench";
import type { Project } from "@/types/projects";

const STAGES = ["idea", "brief", "style", "prototype", "review", "production", "device"] as const;
type Stage = (typeof STAGES)[number];
type Filter = "all" | "attention" | "blocked";
const DEPENDS: Record<Stage, Stage[]> = {
  idea: [],
  brief: ["idea"],
  style: ["brief"],
  prototype: ["brief"],
  review: ["style", "prototype"],
  production: ["review"],
  device: ["production"],
};
function selectedFromUrl(): Stage {
  if (typeof window === "undefined") return "review";
  const value = new URLSearchParams(window.location.search).get("node");
  return STAGES.find((stage) => stage === value) ?? "review";
}

export function ProductionWorkbench({ project }: { project: Project }) {
  const t = useTranslations("projects.production");
  const flow = useProjectFlow(project.id);
  if (flow.isLoading) return <p className="text-muted-foreground p-6 text-sm">{t("loading")}</p>;
  if (flow.isError)
    return (
      <div className="p-6">
        <p className="text-destructive text-sm">{t("loadFailed")}</p>
        <Button className="mt-3" variant="outline" onClick={() => void flow.refetch()}>
          {t("retry")}
        </Button>
      </div>
    );
  if (flow.data)
    return <LiveProductionWorkbench project={project} flow={flow.data} actions={flow} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {project.can_edit && (
        <div className="bg-primary/5 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <div>
            <p className="font-medium">{t("enableTitle")}</p>
            <p className="text-muted-foreground text-sm">{t("enableHint")}</p>
          </div>
          <Button disabled={flow.initialize.isPending} onClick={() => flow.initialize.mutate()}>
            {t("enable")}
          </Button>
        </div>
      )}
      <SampleProductionWorkbench project={project} />
    </div>
  );
}

/** Interactive sample for product review; decisions do not write production data. */
function SampleProductionWorkbench({ project }: { project: Project }) {
  const t = useTranslations("projects.production");
  const [selected, setSelected] = useState<Stage>(selectedFromUrl);
  const [filter, setFilter] = useState<Filter>("all");
  const [mobilePanel, setMobilePanel] = useState<"work" | "outputs">("work");
  const [candidate, setCandidate] = useState<"v1" | "v2">("v2");
  const [styleDecisions, setStyleDecisions] = useState<
    Record<"v1" | "v2", "pending" | "accepted" | "returned">
  >({ v1: "returned", v2: "pending" });
  const styleDecision = styleDecisions[candidate];
  const decideStyle = (decision: "accepted" | "returned") =>
    setStyleDecisions((current) => ({ ...current, [candidate]: decision }));
  useEffect(() => {
    const restore = () => setSelected(selectedFromUrl());
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const select = (stage: Stage) => {
    setSelected(stage);
    setMobilePanel("work");
    const url = new URL(window.location.href);
    url.searchParams.set("node", stage);
    window.history.pushState(null, "", url);
  };
  const status = (stage: Stage) => {
    if (["idea", "brief", "prototype"].includes(stage)) return "accepted";
    if (stage === "style") return styleDecision === "pending" ? "attention" : styleDecision;
    if (stage === "review") return styleDecision === "accepted" ? "attention" : "blocked";
    return "blocked";
  };
  const missing = DEPENDS[selected].filter((stage) => status(stage) !== "accepted");
  const visible = STAGES.filter(
    (stage) =>
      filter === "all" || status(stage) === (filter === "blocked" ? "blocked" : "attention"),
  );
  const done = STAGES.filter((stage) => status(stage) === "accepted").length;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      <header className="bg-card rounded-xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-primary text-xs font-semibold tracking-wide uppercase">
              {t("sampleBadge")}
            </p>
            <h2 className="mt-1 text-xl font-semibold">{t("workspaceTitle")}</h2>
            <p className="text-muted-foreground mt-1 text-sm">{t("sampleNotice")}</p>
          </div>
          <span className="bg-muted rounded-full px-3 py-1.5 text-xs">
            {t("progress", { done, total: STAGES.length })}
          </span>
        </div>
        <div className="bg-muted mt-4 h-1.5 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full rounded-full"
            style={{ width: `${(done / STAGES.length) * 100}%` }}
          />
        </div>
      </header>
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[15rem_minmax(0,1fr)_19rem]">
        <nav aria-label={t("flow")} className="bg-card rounded-xl border p-3 lg:overflow-auto">
          <h3 className="px-2 pb-3 text-sm font-semibold">{t("flow")}</h3>
          <div className="mb-3 flex gap-1 overflow-x-auto" aria-label={t("filters")}>
            {(["all", "attention", "blocked"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={filter === item}
                onClick={() => setFilter(item)}
                className={`rounded-md px-2 py-1 text-xs whitespace-nowrap ${filter === item ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              >
                {t(`filter.${item}`)}
              </button>
            ))}
          </div>
          <ol className="space-y-1">
            {visible.map((stage) => (
              <li key={stage}>
                <button
                  type="button"
                  aria-current={selected === stage ? "step" : undefined}
                  onClick={() => select(stage)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-sm ${selected === stage ? "bg-primary/10 font-medium" : "hover:bg-muted"}`}
                >
                  {status(stage) === "accepted" ? (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                  ) : status(stage) === "blocked" ? (
                    <LockKeyhole className="text-muted-foreground size-4 shrink-0" />
                  ) : status(stage) === "returned" ? (
                    <RotateCcw className="size-4 shrink-0 text-rose-600" />
                  ) : (
                    <Circle className="size-4 shrink-0 text-amber-600" />
                  )}
                  <span className="min-w-0 flex-1">{t(`stages.${stage}`)}</span>
                  <span className="text-muted-foreground text-[10px]">
                    {t(`status.${status(stage)}`)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <section
          aria-label={t("discussion")}
          className="bg-card min-w-0 rounded-xl border p-4 sm:p-5"
        >
          <div className="border-b pb-4">
            <p className="text-muted-foreground text-xs">
              {t("nodeContext", { project: project.name })}
            </p>
            <h3 className="mt-1 text-lg font-semibold">{t(`stages.${selected}`)}</h3>
            <p className="text-muted-foreground mt-1 text-sm">{t(`guidance.${selected}`)}</p>
          </div>
          <div className="mt-3 flex gap-1 border-b sm:hidden">
            <button
              type="button"
              className={`px-3 py-2 text-sm ${mobilePanel === "work" ? "border-primary border-b-2" : "text-muted-foreground"}`}
              onClick={() => setMobilePanel("work")}
            >
              {t("workPanel")}
            </button>
            <button
              type="button"
              className={`px-3 py-2 text-sm ${mobilePanel === "outputs" ? "border-primary border-b-2" : "text-muted-foreground"}`}
              onClick={() => setMobilePanel("outputs")}
            >
              {t("deliverables")}
            </button>
          </div>
          <div className={mobilePanel === "outputs" ? "hidden sm:block" : "block"}>
            <h4 className="mt-5 text-xs font-semibold">{t("inputs")}</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {DEPENDS[selected].length ? (
                DEPENDS[selected].map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => select(stage)}
                    className="bg-muted rounded-lg px-3 py-2 text-xs hover:underline"
                  >
                    {t(`stages.${stage}`)} · {t(`status.${status(stage)}`)}
                  </button>
                ))
              ) : (
                <span className="text-muted-foreground text-sm">{t("noInputs")}</span>
              )}
            </div>
            <div
              className={`mt-5 rounded-xl border p-4 ${missing.length ? "border-amber-500/40 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}
            >
              <p className="font-medium">{t(missing.length ? "blockedTitle" : "readyTitle")}</p>
              <p className="text-muted-foreground mt-1 text-sm">
                {missing.length
                  ? t("blockedBy", {
                      names: missing.map((stage) => t(`stages.${stage}`)).join("、"),
                    })
                  : t("readyDescription")}
              </p>
              {missing.length > 0 && (
                <p className="text-muted-foreground mt-2 text-xs">{t("parallelHint")}</p>
              )}
            </div>
            <div className="mt-5 border-t pt-4">
              <h4 className="text-sm font-semibold">{t("professionalWorkspace")}</h4>
              <p className="text-muted-foreground mt-1 text-sm">
                {t(
                  selected === "prototype"
                    ? "prototypeHint"
                    : selected === "production"
                      ? "workbenchHint"
                      : "discussionHint",
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {project.can_use && (
                  <Button asChild size="sm">
                    <Link href={ROUTES.PROJECT_CHAT(project.id)}>{t("discuss")}</Link>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=apps`}>
                    {t("openApps")}
                  </Link>
                </Button>
              </div>
            </div>
          </div>
          {mobilePanel === "outputs" && (
            <div className="mt-4 sm:hidden">
              <Outputs />
            </div>
          )}
        </section>
        <aside
          aria-label={t("deliverables")}
          className="bg-card hidden rounded-xl border p-4 sm:block sm:p-5"
        >
          <Outputs />
        </aside>
      </div>
    </div>
  );

  function Outputs() {
    return (
      <>
        <h3 className="font-semibold">{t("deliverables")}</h3>
        <p className="text-muted-foreground mt-1 text-sm">{t("outputHint")}</p>
        {selected === "review" && (
          <div className="mt-4">
            <label htmlFor="candidate" className="text-xs font-semibold">
              {t("candidate")}
            </label>
            <select
              id="candidate"
              value={candidate}
              onChange={(event) => setCandidate(event.target.value as "v1" | "v2")}
              className="bg-background mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            >
              <option value="v1">{t("candidateV1")}</option>
              <option value="v2">{t("candidateV2")}</option>
            </select>
          </div>
        )}
        <div className="mt-4 space-y-2">
          {(["first", "second"] as const).map((output, index) => (
            <div key={output} className="rounded-lg border p-3">
              <div className="flex items-center gap-2">
                {selected === "review" && index === 0 ? (
                  <CheckCircle2 className="size-4 text-emerald-600" />
                ) : (
                  <Circle className="text-muted-foreground size-4" />
                )}
                <span className="text-sm font-medium">{t(`outputs.${selected}.${output}`)}</span>
              </div>
              <p className="text-muted-foreground mt-1 pl-6 text-xs">
                {selected === "review"
                  ? t(
                      index === 0
                        ? "gameplayAccepted"
                        : `style${styleDecision === "returned" ? "Returned" : styleDecision === "accepted" ? "Accepted" : "Pending"}`,
                    )
                  : t("noVersion")}
              </p>
            </div>
          ))}
        </div>
        {selected === "review" && project.can_edit && (
          <div className="mt-4 space-y-2">
            <p className="text-muted-foreground text-xs">{t("demoActionNote")}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => decideStyle("returned")}>
                {t("returnStyle")}
              </Button>
              <Button size="sm" onClick={() => decideStyle("accepted")}>
                {t("acceptStyle")}
              </Button>
            </div>
          </div>
        )}
        <div className="mt-5 border-t pt-4">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=files`}>{t("openFiles")}</Link>
          </Button>
        </div>
      </>
    );
  }
}
