"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CheckCircle2, Circle, LockKeyhole, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import { ROUTES } from "@/lib/constants";
import type {
  DeliverableVersion,
  FlowNode,
  ProjectFlow,
  ReviewDecision,
} from "@/lib/project-flow-api";
import type { Project } from "@/types/projects";

const STAGES = ["idea", "brief", "style", "prototype", "review", "production", "device"] as const;
type Stage = (typeof STAGES)[number];
type Filter = "all" | "attention" | "blocked";
type Actions = ReturnType<typeof useProjectFlow>;

function accepted(version: DeliverableVersion) {
  return version.decisions.some(
    (decision) => decision.dimension === "overall" && decision.verdict === "accepted",
  );
}

function stageStatus(node: FlowNode, nodes: FlowNode[]) {
  const current = node.deliverables.at(-1);
  if (current && accepted(current)) return "accepted";
  if (current?.decisions.some((decision) => decision.verdict === "returned")) return "returned";
  if (
    node.required_inputs.some(
      (key) => !nodes.find((item) => item.key === key)?.deliverables.some(accepted),
    )
  )
    return "blocked";
  return "attention";
}

function initialStage(): Stage {
  if (typeof window === "undefined") return "idea";
  const key = new URLSearchParams(window.location.search).get("node");
  return STAGES.find((stage) => stage === key) ?? "idea";
}

export function LiveProductionWorkbench({
  project,
  flow,
  actions,
}: {
  project: Project;
  flow: ProjectFlow;
  actions: Actions;
}) {
  const t = useTranslations("projects.production");
  const [selected, setSelected] = useState<Stage>(initialStage);
  const [filter, setFilter] = useState<Filter>("all");
  const [mobilePanel, setMobilePanel] = useState<"work" | "outputs">("work");
  const [versionId, setVersionId] = useState("");
  const [newVersion, setNewVersion] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [externalTaskId, setExternalTaskId] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [dimension, setDimension] = useState<ReviewDecision["dimension"]>("overall");
  const [note, setNote] = useState("");
  const node = flow.nodes.find((item) => item.key === selected);
  if (!node) return null;
  const candidates = [...node.deliverables].reverse();
  const candidate = candidates.find((item) => item.id === versionId) ?? candidates[0];
  const status = (stage: Stage) =>
    stageStatus(
      flow.nodes.find((item) => item.key === stage)!,
      flow.nodes,
    );
  const visible = STAGES.filter(
    (stage) =>
      filter === "all" || status(stage) === (filter === "blocked" ? "blocked" : "attention"),
  );
  const done = STAGES.filter((stage) => status(stage) === "accepted").length;
  const missing = node.required_inputs.filter(
    (key) => !flow.nodes.find((item) => item.key === key)?.deliverables.some(accepted),
  );
  const select = (stage: Stage) => {
    setSelected(stage);
    setVersionId("");
    setInputs({});
    setMobilePanel("work");
    const url = new URL(window.location.href);
    url.searchParams.set("node", stage);
    window.history.pushState(null, "", url);
  };
  const register = () => {
    if (!newVersion.trim()) return;
    actions.addDeliverable.mutate(
      {
        nodeKey: node.key,
        data: {
          kind:
            selected === "prototype"
              ? "prototype"
              : selected === "device"
                ? "build"
                : "deliverable",
          version: newVersion.trim(),
          reference_url: referenceUrl.trim() || null,
          external_task_id: externalTaskId.trim() || null,
          input_versions: inputs,
          expected_node_revision: node.revision,
        },
      },
      {
        onSuccess: () => {
          setNewVersion("");
          setReferenceUrl("");
          setExternalTaskId("");
          setInputs({});
        },
      },
    );
  };
  const decide = (verdict: ReviewDecision["verdict"]) => {
    if (!candidate) return;
    actions.decide.mutate(
      {
        nodeKey: node.key,
        deliverableId: candidate.id,
        data: { dimension, verdict, note: note.trim(), expected_node_revision: node.revision },
      },
      { onSuccess: () => setNote("") },
    );
  };
  const renderOutputs = (surface: "mobile" | "desktop") => (
    <div>
      <h3 className="font-semibold">{t("deliverables")}</h3>
      <p className="text-muted-foreground mt-1 text-sm">{t("liveOutputHint")}</p>
      {candidates.length > 0 ? (
        <>
          <label className="mt-4 block text-xs font-semibold" htmlFor={`flow-candidate-${surface}`}>
            {t("candidate")}
          </label>
          <select
            id={`flow-candidate-${surface}`}
            value={candidate?.id}
            onChange={(event) => setVersionId(event.target.value)}
            className="bg-background mt-1 w-full rounded-lg border px-3 py-2 text-sm"
          >
            {candidates.map((item) => (
              <option key={item.id} value={item.id}>
                {item.version} · {item.kind}
              </option>
            ))}
          </select>
          {candidate && (
            <div className="mt-3 rounded-lg border p-3 text-sm">
              <p className="font-medium">{candidate.version}</p>
              {candidate.reference_url && (
                <a
                  href={candidate.reference_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary mt-2 block break-all underline"
                >
                  {t("openCandidate")}
                </a>
              )}
              {candidate.external_task_id && (
                <p className="text-muted-foreground mt-2 text-xs break-all">
                  {t("externalTask")}: {candidate.external_task_id}
                </p>
              )}
              <p className="text-muted-foreground mt-2 text-xs">
                {t("createdAt")}: {new Date(candidate.created_at).toLocaleString()}
              </p>
              <div className="mt-3 space-y-2">
                {candidate.decisions.map((item) => (
                  <div key={item.id} className="bg-muted rounded-md p-2 text-xs">
                    <p className="font-medium">
                      {t(`dimension.${item.dimension}`)} · {t(`status.${item.verdict}`)}
                    </p>
                    {item.note && <p className="mt-1 whitespace-pre-wrap">{item.note}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {project.can_edit && candidate && (
            <div className="mt-4 space-y-2 border-t pt-4">
              <label htmlFor={`flow-dimension-${surface}`} className="text-xs font-semibold">
                {t("reviewDimension")}
              </label>
              <select
                id={`flow-dimension-${surface}`}
                value={dimension}
                onChange={(event) =>
                  setDimension(event.target.value as ReviewDecision["dimension"])
                }
                className="bg-background w-full rounded-lg border px-3 py-2 text-sm"
              >
                {(["overall", "gameplay", "art", "performance"] as const).map((item) => (
                  <option key={item} value={item}>
                    {t(`dimension.${item}`)}
                  </option>
                ))}
              </select>
              {candidate.decisions.some((item) => item.dimension === dimension) ? (
                <p className="text-muted-foreground text-xs">{t("alreadyDecided")}</p>
              ) : (
                <>
                  <textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    maxLength={5000}
                    placeholder={t("reviewNote")}
                    className="bg-background min-h-20 w-full rounded-lg border p-2 text-sm"
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={actions.decide.isPending || !note.trim()}
                      onClick={() => decide("returned")}
                    >
                      {t("returnCandidate")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={actions.decide.isPending}
                      onClick={() => decide("accepted")}
                    >
                      {t("acceptCandidate")}
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="text-muted-foreground mt-4 text-sm">{t("noVersion")}</p>
      )}
      <Button asChild variant="outline" size="sm" className="mt-5 w-full">
        <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=files`}>{t("openFiles")}</Link>
      </Button>
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      <header className="bg-card rounded-xl border p-4 sm:p-5">
        <p className="text-primary text-xs font-semibold tracking-wide uppercase">
          {t("liveBadge")}
        </p>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-semibold">{t("workspaceTitle")}</h2>
          <span className="bg-muted rounded-full px-3 py-1.5 text-xs">
            {t("progress", { done, total: STAGES.length })}
          </span>
        </div>
        <p className="text-muted-foreground mt-1 text-sm">{t("liveNotice")}</p>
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
              onClick={() => setMobilePanel("work")}
              className={`px-3 py-2 text-sm ${mobilePanel === "work" ? "border-primary border-b-2" : "text-muted-foreground"}`}
            >
              {t("workPanel")}
            </button>
            <button
              type="button"
              onClick={() => setMobilePanel("outputs")}
              className={`px-3 py-2 text-sm ${mobilePanel === "outputs" ? "border-primary border-b-2" : "text-muted-foreground"}`}
            >
              {t("deliverables")}
            </button>
          </div>
          <div className={mobilePanel === "outputs" ? "hidden sm:block" : "block"}>
            <h4 className="mt-5 text-xs font-semibold">{t("inputs")}</h4>
            <div className="mt-2 flex flex-wrap gap-2">
              {node.required_inputs.length ? (
                node.required_inputs.map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => select(key as Stage)}
                    className="bg-muted rounded-lg px-3 py-2 text-xs hover:underline"
                  >
                    {t(`stages.${key as Stage}`)} · {t(`status.${status(key as Stage)}`)}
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
                      names: missing.map((key) => t(`stages.${key as Stage}`)).join("、"),
                    })
                  : t("readyDescription")}
              </p>
            </div>
            {project.can_use && (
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
                  <Button asChild size="sm">
                    <Link href={ROUTES.PROJECT_CHAT(project.id)}>{t("discuss")}</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=apps`}>
                      {t("openApps")}
                    </Link>
                  </Button>
                </div>
              </div>
            )}
            {project.can_use && (
              <div className="mt-5 border-t pt-4">
                <h4 className="text-sm font-semibold">{t("registerCandidate")}</h4>
                <p className="text-muted-foreground mt-1 text-xs">{t("registerHint")}</p>
                <div className="mt-3 space-y-2">
                  {node.required_inputs.map((key) => {
                    const source = flow.nodes.find((item) => item.key === key);
                    const approved = source?.deliverables.filter(accepted) ?? [];
                    return (
                      <label key={key} className="block text-xs">
                        {t(`stages.${key as Stage}`)}
                        <select
                          value={inputs[key] ?? ""}
                          onChange={(event) =>
                            setInputs((old) => ({ ...old, [key]: event.target.value }))
                          }
                          className="bg-background mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                        >
                          <option value="">{t("chooseInput")}</option>
                          {approved.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.version}
                            </option>
                          ))}
                        </select>
                      </label>
                    );
                  })}
                  <input
                    value={newVersion}
                    onChange={(event) => setNewVersion(event.target.value)}
                    maxLength={80}
                    placeholder={t("versionPlaceholder")}
                    className="bg-background w-full rounded-lg border px-3 py-2 text-sm"
                  />
                  <input
                    value={referenceUrl}
                    onChange={(event) => setReferenceUrl(event.target.value)}
                    type="url"
                    placeholder={t("referencePlaceholder")}
                    className="bg-background w-full rounded-lg border px-3 py-2 text-sm"
                  />
                  <input
                    value={externalTaskId}
                    onChange={(event) => setExternalTaskId(event.target.value)}
                    maxLength={200}
                    placeholder={t("taskPlaceholder")}
                    className="bg-background w-full rounded-lg border px-3 py-2 text-sm"
                  />
                  <Button
                    size="sm"
                    disabled={
                      actions.addDeliverable.isPending ||
                      !newVersion.trim() ||
                      node.required_inputs.some((key) => !inputs[key])
                    }
                    onClick={register}
                  >
                    {t("register")}
                  </Button>
                </div>
              </div>
            )}
          </div>
          {mobilePanel === "outputs" && (
            <div className="mt-4 sm:hidden">{renderOutputs("mobile")}</div>
          )}
        </section>
        <aside
          aria-label={t("deliverables")}
          className="bg-card hidden rounded-xl border p-4 sm:block sm:p-5"
        >
          {renderOutputs("desktop")}
        </aside>
      </div>
    </div>
  );
}
