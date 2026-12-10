"use client";

import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useWorkflow, useWorkflowVersion } from "@/hooks/use-workflows";
import { useProjectFlowDetails, useMilestoneWorkflow } from "@/hooks/use-project-flow";

import { useUrlState } from "@/hooks/use-url-state";
import { complete, milestoneStatusKey } from "@/lib/project-flow-items";
import { getWorkflowRun } from "@/lib/workflows/runs-api";
import { qk } from "@/lib/query-keys";

import type { FlowNode } from "@/lib/project-flow-api";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@/components/ui";
import { ErrorState, LoadingState } from "@/components/states";
import { WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import { useProjectResources } from "@/hooks/use-project-resources";
import { useProjectWorkflow } from "@/hooks/use-project-workflow";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { ProjectWorkflowRun } from "@/lib/project-workflow-api";
import { currentProjectStage } from "@/lib/project-workflow-navigation";
import { isRunTerminal } from "@/lib/workflows/types";
import type { Project } from "@/types/projects";
import { ProjectNativeRunView, ProjectWorkflowGraph } from "./project-native-run-view";

function activeRun(runs: ProjectWorkflowRun[], selectedId: string | null) {
  const byDepthThenTime = (left: ProjectWorkflowRun, right: ProjectWorkflowRun) =>
    right.depth - left.depth || right.created_at.localeCompare(left.created_at);
  return (
    runs.find((run) => run.id === selectedId) ??
    currentProjectStage(runs) ??
    [...runs].sort(byDepthThenTime)[0] ??
    null
  );
}

/** The project's native flow: one root and its real child runs, approvals and files. */
/** Project phases are the real project flow nodes; linked workflows do not replace them. */
export function ProjectWorkflowWorkspace({
  project,
  linkedRunId,
}: {
  project: Project;
  linkedRunId?: string | null;
}) {
  const flow = useProjectFlowDetails(project.id);
  const [nodeParam, setNode] = useUrlState("node");
  const labels = useTranslations("projects.production");
  const errors = useTranslations("errors");
  const t = useTranslations("projects.taskWorkspace");
  if (flow.isLoading) return <LoadingState variant="skeleton-list" rows={3} />;
  if (flow.error)
    return (
      <ErrorState
        description={getErrorMessage(flow.error, errors)}
        cta={{ label: labels("retry"), onClick: () => void flow.refetch() }}
      />
    );
  if (!flow.data?.nodes.length || (linkedRunId && !nodeParam)) {
    return <LinkedMainWorkspace project={project} linkedRunId={linkedRunId} />;
  }
  const nodes = flow.data.nodes;
  const selected =
    nodes.find((node) => node.key === nodeParam) ??
    nodes.find((node) => !complete(node)) ??
    nodes[0]!;
  return (
    <ProjectPhaseRun
      key={selected.id}
      project={project}
      nodes={nodes}
      node={selected}
      linkedRunId={linkedRunId}
      onNode={setNode}
      title={t("projectStages")}
    />
  );
}
function ProjectPhaseRun({
  project,
  nodes,
  node,
  linkedRunId,
  onNode,
  title,
}: {
  project: Project;
  nodes: FlowNode[];
  node: FlowNode;
  linkedRunId?: string | null;
  onNode: (key: string) => void;
  title: string;
}) {
  const t = useTranslations("projects.production");
  const native = useTranslations("projects.production.nativeWorkflow");
  const taskCopy = useTranslations("projects.taskWorkspace");
  const runLabels = useTranslations("projects.workspaceV2");

  const errors = useTranslations("errors");
  const locale = useLocale();

  const binding = useMilestoneWorkflow(project.id, node.key);
  const [selectedId, setSelectedId] = useState<string | null>(linkedRunId ?? null);
  const [panel, setPanel] = useState<"stages" | "run">("run");
  const [starting, setStarting] = useState(false);
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState("");
  const ids = binding.query.data?.run_ids ?? [];
  const queries = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.workflows.run(id),
      queryFn: () => getWorkflowRun(id),
      retry: false,
      refetchInterval: 10000,
    })),
  });
  const runs = queries
    .flatMap((query) =>
      query.data && !query.error && query.data.workflow_id === binding.query.data?.id
        ? [query.data]
        : [],
    )
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const selected =
    runs.find((run) => run.id === selectedId) ??
    runs.find((run) => !isRunTerminal(run.status)) ??
    runs[0];
  const requestedError =
    selectedId && ids.includes(selectedId)
      ? queries[ids.indexOf(selectedId)]?.error
      : !selected
        ? queries.find((query) => query.error)?.error
        : null;
  const canStart = project.can_use && binding.query.data?.can_start === true;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div role="group" aria-label={title} className="flex gap-2 lg:hidden">
        <Button
          variant={panel === "stages" ? "secondary" : "ghost"}
          onClick={() => setPanel("stages")}
        >
          {title}
        </Button>
        <Button variant={panel === "run" ? "secondary" : "ghost"} onClick={() => setPanel("run")}>
          {runLabels("currentExecution")}
        </Button>
      </div>
      <div className="bg-card grid min-h-0 flex-1 overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_14rem]">
        <section
          className={
            "min-h-0 min-w-0 flex-col overflow-auto lg:flex " +
            (panel === "run" ? "flex" : "hidden")
          }
        >
          <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-3 border-b px-4 py-3">
            <h2 className="min-w-0 flex-1 text-sm font-semibold">{t("stages." + node.key)}</h2>
            {runs.length > 0 && (
              <label className="min-w-0 max-sm:order-last max-sm:w-full">
                <span className="sr-only">
                  {selected && !isRunTerminal(selected.status)
                    ? runLabels("currentExecution")
                    : runLabels("history")}
                </span>
                <select
                  className="border-input bg-background h-9 max-w-full rounded-lg border px-3 text-sm max-sm:h-11 max-sm:w-full"
                  value={selected?.id ?? ""}
                  onChange={(event) => setSelectedId(event.target.value)}
                >
                  {runs.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.created_at ? formatDateTime(run.created_at, locale) : run.id.slice(0, 8)}
                      {" · "}
                      {run.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {canStart && (
              <Button
                size="sm"
                variant="outline"
                className="h-9 max-sm:min-h-11"
                aria-expanded={starting}
                onClick={() => setStarting(!starting)}
              >
                {native("start")}
              </Button>
            )}
          </div>
          {binding.query.isLoading ? (
            <LoadingState variant="pending" />
          ) : binding.query.error ? (
            <ErrorState
              description={getErrorMessage(binding.query.error, errors)}
              cta={{ label: t("retry"), onClick: () => void binding.query.refetch() }}
            />
          ) : (
            <>
              {starting && canStart && (
                <form
                  className="bg-muted/20 space-y-3 border-b p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    binding.start.mutate(
                      { brief: brief.trim(), reference },
                      {
                        onSuccess: (run) => {
                          setSelectedId(run.id);
                          setStarting(false);
                        },
                      },
                    );
                  }}
                >
                  <label className="block text-sm">
                    {native("brief")}
                    <Textarea
                      required
                      maxLength={8000}
                      value={brief}
                      onChange={(event) => setBrief(event.target.value)}
                    />
                  </label>
                  <label className="block text-sm">
                    {native("reference")}
                    <Textarea
                      maxLength={24000}
                      value={reference}
                      onChange={(event) => setReference(event.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    className="h-9 max-sm:min-h-11"
                    disabled={!brief.trim() || binding.start.isPending}
                  >
                    {native("start")}
                  </Button>
                  {binding.start.error && (
                    <ErrorState description={getErrorMessage(binding.start.error, errors)} />
                  )}
                </form>
              )}
              {requestedError ? (
                <ErrorState description={getErrorMessage(requestedError, errors)} />
              ) : queries.some((query) => query.isLoading) && !selected ? (
                <LoadingState variant="pending" />
              ) : selected ? (
                <div className="flex min-h-[24rem] min-w-0 flex-1 flex-col lg:min-h-0">
                  <ProjectNativeRunView key={selected.id} runId={selected.id} />
                </div>
              ) : binding.query.data ? (
                <StagePublishedGraph workflowId={binding.query.data.id} />
              ) : (
                <p className="text-muted-foreground flex flex-1 items-center justify-center p-8 text-center text-sm">
                  {taskCopy("noPhaseWorkflow")}
                </p>
              )}
            </>
          )}
        </section>
        <aside
          aria-label={title}
          className={
            "bg-muted/15 min-h-0 space-y-3 overflow-auto border-b p-4 lg:block lg:border-b-0 lg:border-l " +
            (panel === "stages" ? "" : "hidden")
          }
        >
          <h2 className="px-2 text-sm font-semibold">{title}</h2>
          <ol className="space-y-1">
            {nodes.map((phase) => (
              <li key={phase.id}>
                <button
                  type="button"
                  className="hover:bg-muted aria-[current=step]:bg-accent w-full rounded-lg px-3 py-2.5 text-start"
                  aria-current={phase.id === node.id ? "step" : undefined}
                  onClick={() => {
                    onNode(phase.key);
                    setPanel("run");
                  }}
                >
                  <span className="block text-sm font-medium">{t("stages." + phase.key)}</span>
                  <span className="text-muted-foreground text-xs">
                    {t(milestoneStatusKey(phase, nodes))}
                  </span>
                  {phase.id === node.id && selected && (
                    <WorkflowRunStatusBadge status={selected.status} />
                  )}
                </button>
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
}
/** A stage without executions previews only its frozen published version. */
function StagePublishedGraph({ workflowId }: { workflowId: string }) {
  const t = useTranslations("projects.taskWorkspace");
  const errors = useTranslations("errors");
  const detail = useWorkflow(workflowId);
  const versionId = detail.workflow?.current_version_id ?? null;
  const snapshot = useWorkflowVersion(workflowId, versionId);
  if (detail.isLoading || (versionId && snapshot.isLoading))
    return <LoadingState variant="pending" />;
  if (detail.error || snapshot.error)
    return (
      <ErrorState
        description={getErrorMessage(detail.error ?? snapshot.error, errors)}
        cta={{
          label: t("retry"),
          onClick: () => {
            void detail.refetch();
            if (versionId) void snapshot.refetch();
          },
        }}
      />
    );
  if (!versionId || !snapshot.version)
    return <p className="text-muted-foreground p-8 text-center text-sm">{t("phaseUnpublished")}</p>;
  return (
    <div className="flex min-h-[24rem] flex-1 flex-col lg:min-h-0">
      <p className="text-muted-foreground flex shrink-0 flex-wrap gap-2 border-b px-4 py-2 text-xs">
        <span>{t("noPhaseRuns")}</span>
        <span>{t("publishedStage", { version: snapshot.version.version })}</span>
      </p>
      <ProjectWorkflowGraph graph={snapshot.version.graph} />
    </div>
  );
}
function LinkedMainWorkspace({
  project,
  linkedRunId,
}: {
  project: Project;
  linkedRunId?: string | null;
}) {
  const t = useTranslations("projects.workflow");
  const runLabels = useTranslations("pages.runs");
  const workspace = useTranslations("projects.workspaceV2");
  const errors = useTranslations("errors");
  const locale = useLocale();
  const binding = useProjectWorkflow(project.id);
  const resources = useProjectResources(project.id);
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState("");
  const [rootId, setRootId] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [panel, setPanel] = useState<"stages" | "run">("run");
  const viewLabels = useTranslations("projects.workflowRunView");
  if (binding.isLoading || resources.isLoading)
    return <LoadingState variant="skeleton-list" rows={3} />;
  if (binding.error || resources.error)
    return <ErrorState description={getErrorMessage(binding.error ?? resources.error, errors)} />;
  const workflow = binding.data;
  if (!workflow)
    return (
      <div className="p-6">
        <p>{t("unbound")}</p>
        <Button asChild variant="outline" className="mt-3">
          <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=resources`}>
            {t("openResources")}
          </Link>
        </Button>
      </div>
    );

  const roots = workflow.runs.filter((run) => run.id === run.root_run_id);
  const linkedRoot = workflow.runs.find((run) => run.id === linkedRunId)?.root_run_id;
  const root =
    roots.find((run) => run.id === (rootId ?? linkedRoot)) ??
    roots.find((run) => !isRunTerminal(run.status)) ??
    roots[0] ??
    null;
  const chain = workflow.runs.filter((run) => run.root_run_id === root?.id);
  const selected = activeRun(chain, runId ?? (rootId === null ? (linkedRunId ?? null) : null));
  const priorRoots: ProjectWorkflowRun[] = [];
  const seen = new Set<string>();
  let priorId = root?.retry_of_run_id;
  while (priorId && !seen.has(priorId)) {
    seen.add(priorId);
    const prior = roots.find((run) => run.id === priorId);
    if (!prior) break;
    priorRoots.push(prior);
    priorId = prior.retry_of_run_id;
  }
  const earlierCompletedStage = (workflowId: string) =>
    priorRoots
      .flatMap((prior) => workflow.runs.filter((run) => run.root_run_id === prior.id))
      .find((run) => run.workflow_id === workflowId && run.status === "succeeded");
  const linked = (resources.data?.items ?? [])
    .filter((item) => item.kind === "workflow" && item.resource_id !== workflow.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex gap-2 lg:hidden" role="group" aria-label={t("stages")}>
        <Button
          variant={panel === "stages" ? "secondary" : "ghost"}
          onClick={() => setPanel("stages")}
        >
          {t("stages")}
        </Button>
        <Button variant={panel === "run" ? "secondary" : "ghost"} onClick={() => setPanel("run")}>
          {viewLabels("graph")}
        </Button>
      </div>
      <div className="bg-card grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-xl border lg:grid-cols-[minmax(0,1fr)_14rem]">
        <section
          className={
            "min-h-0 min-w-0 flex-col gap-3 overflow-auto p-3 lg:flex " +
            (panel === "run" ? "flex" : "hidden")
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t("execution")}</h2>
            <Button asChild size="sm" variant="outline">
              <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=chats`}>{t("discussion")}</Link>
            </Button>
          </div>
          {workflow.can_start && !workflow.supports_brief_form && (
            <Button asChild size="sm">
              <Link
                href={`${ROUTES.WORKFLOW_RUNS(workflow.id)}?start=published&project=${encodeURIComponent(project.id)}`}
              >
                {t("start")}
              </Link>
            </Button>
          )}
          {workflow.can_start && workflow.supports_brief_form && root && (
            <Button
              size="sm"
              variant="outline"
              aria-expanded={starting}
              onClick={() => setStarting(!starting)}
            >
              {starting ? workspace("cancelStart") : workspace("startRound")}
            </Button>
          )}
          {workflow.can_start && workflow.supports_brief_form && (!root || starting) && (
            <form
              className="space-y-3 rounded-lg border p-3"
              onSubmit={(event) => {
                event.preventDefault();
                binding.start.mutate(
                  { brief: brief.trim(), reference: reference.trim() },
                  {
                    onSuccess: (run) => {
                      setRootId(run.id);
                      setRunId(null);
                      setStarting(false);
                    },
                  },
                );
              }}
            >
              <h3 className="font-medium">{t("startTitle")}</h3>
              <label className="block text-sm">
                {t("brief")}
                <Textarea
                  value={brief}
                  onChange={(event) => setBrief(event.target.value)}
                  required
                  maxLength={8000}
                />
              </label>
              <label className="block text-sm">
                {t("reference")}
                <Textarea
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  maxLength={24000}
                />
              </label>
              <Button type="submit" size="sm" disabled={!brief.trim() || binding.start.isPending}>
                {t("start")}
              </Button>
              {binding.start.error && (
                <p role="alert">{getErrorMessage(binding.start.error, errors)}</p>
              )}
            </form>
          )}
          {roots.length > 0 && (
            <label className="block text-sm">
              {t("round")}
              <select
                className="bg-background mt-1 w-full rounded border p-2"
                value={root?.id ?? ""}
                onChange={(event) => {
                  setRootId(event.target.value);
                  setRunId(null);
                }}
              >
                {roots.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.created_at
                      ? formatDateTime(item.created_at, locale)
                      : item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {selected ? (
            <div className="flex min-h-[32rem] flex-1 flex-col">
              <ProjectNativeRunView key={selected.id} runId={selected.id} />
            </div>
          ) : (
            <p className="text-muted-foreground rounded-xl border p-8 text-center text-sm">
              {t("noRun")}
            </p>
          )}
        </section>
        <aside
          className={
            "min-h-0 min-w-0 space-y-4 overflow-auto border-b p-4 lg:block lg:border-b-0 lg:border-l " +
            (panel === "stages" ? "" : "hidden")
          }
          aria-label={t("stages")}
        >
          <h2 className="font-semibold">{t("stages")}</h2>
          <button
            type="button"
            className="hover:bg-muted w-full rounded p-2 text-left text-sm"
            aria-current={selected?.workflow_id === workflow.id ? "step" : undefined}
            disabled={!root}
            onClick={() => root && setRunId(root.id)}
          >
            <span className="block font-medium">{workflow.name}</span>
            {root && <WorkflowRunStatusBadge status={root.status} />}
          </button>
          <ol className="space-y-1">
            {linked.map((item) => {
              const latest = chain.find((run) => run.workflow_id === item.resource_id);
              const previous = latest ? null : earlierCompletedStage(item.resource_id);
              return (
                <li key={item.resource_id}>
                  {latest ? (
                    <button
                      type="button"
                      className="hover:bg-muted w-full rounded p-2 text-left text-sm"
                      aria-current={selected?.id === latest.id ? "step" : undefined}
                      onClick={() => {
                        setRunId(latest.id);
                        setPanel("run");
                      }}
                    >
                      <span className="block font-medium">{item.name}</span>
                      <WorkflowRunStatusBadge status={latest.status} />
                    </button>
                  ) : previous ? (
                    <Link
                      className="hover:bg-muted block w-full rounded p-2 text-left text-sm"
                      href={ROUTES.WORKFLOW_RUN_DETAIL(previous.workflow_id, previous.id)}
                    >
                      <span className="block font-medium">{item.name}</span>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="outline">{runLabels("previousRun")}</Badge>
                        <WorkflowRunStatusBadge status={previous.status} />
                      </div>
                    </Link>
                  ) : (
                    <span className="text-muted-foreground block w-full p-2 text-sm">
                      <span className="block font-medium">{item.name}</span>
                      {t("notStarted")}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </aside>
      </div>
    </div>
  );
}
