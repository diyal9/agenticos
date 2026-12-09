"use client";
import { shortNodeId } from "@/lib/workflows/types";

import { useMoney } from "@/components/providers/currency-provider";

import {
  WorkflowRunLoading,
  WORKFLOW_RUN_LAYOUT,
  WORKFLOW_RUN_PANELS,
} from "@/components/workflows/workflow-run-loading";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useConsoleRouter as useRouter } from "@/hooks/use-console-router";
import {
  AlertTriangle,
  Bug,
  Ellipsis,
  ExternalLink,
  RotateCcw,
  ScrollText,
  Square,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Skeleton,
} from "@/components/ui";
import {
  NodeRunOverlayProvider,
  summarizeNodeRuns,
  WorkflowCanvas,
} from "@/components/workflows/canvas";
import { ApprovalVerdict } from "@/components/workflows/node-editor/approval-verdict";
import { NodeEditorDialog } from "@/components/workflows/node-editor";
import { WorkflowRunQuestions } from "@/components/workflows/runs/run-questions";
import { RunAnswer } from "@/components/workflows/runs/run-answer";
import { outcomeLabels } from "@/components/workflows/logs/outcome-labels";
import { StepLogs } from "@/components/workflows/logs/step-logs";
import { SetAsideSteps } from "@/components/workflows/runs/set-aside-steps";
import { RunFiles } from "@/components/workflows/runs/run-files";
import {
  RunIdentity,
  RunRetryReference,
  RunSource,
  shortRunId,
} from "@/components/workflows/runs/run-reference";
import { ReplyExpectationControl } from "@/components/workflows/runs/reply-expectation-control";
import { StepAttentionDialog } from "@/components/workflows/runs/step-attention-dialog";
import { NodeRunStatusLabel, WorkflowRunStatusBadge } from "@/components/workflows/runs/run-status";
import {
  useCausingRun,
  useNodeCatalog,
  usePermissions,
  useWorkflow,
  useWorkflowRun,
  useWorkflowVersion,
} from "@/hooks";
import { ErrorState } from "@/components/states";
import { getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { formatDateTime, formatRunDuration } from "@/lib/utils";
import { routesErrors } from "@/lib/workflows/ports";
import { NativeDisclosure } from "@/components/ui/native-disclosure";
import { JsonView } from "@/components/ui/json-view";
import { isRecord } from "@/components/workflows/property-panel/schema-model";
import {
  pythonCallOf,
  statusWithPythonCall,
  iterationDataOf,
  iterationOf,
  stepDataOf,
  stepsTaken,
} from "@/lib/workflows/step-data";
import {
  isRunRetryable,
  isRunTerminal,
  type NodeInstance,
  nodeDisplayName,
  type WorkflowNodeRunRead,
} from "@/lib/workflows/types";
import { Perm } from "@/types/permissions";
import { useWorkflowEditorStore } from "@/stores";

interface PageProps {
  params: Promise<{ id: string; runId: string }>;
}

/**
 * One run: the graph it executed, coloured by what each step did, beside its
 * figures, its error, its output and every step it took.
 *
 * The graph is the run's own - its version's, or a test run's draft snapshot -
 * seeded into the editor store for the read-only canvas the editor uses, so a
 * loop body opens the same way and shows each step's iterations. While the run
 * is live, its state and steps are read again every couple of seconds.
 */
export default function WorkflowRunPage({ params }: PageProps) {
  const { id, runId } = use(params);
  const initialTab = useSearchParams().get("tab") === "output" ? "output" : "steps";
  const t = useTranslations("pages.workflows");
  const runLabels = useTranslations("pages.runs");
  const locale = useLocale();
  const money = useMoney();
  const common = useTranslations("common");
  const errors = useTranslations("errors");
  const { workflow, error: workflowError, refetch: refetchWorkflow } = useWorkflow(id);
  const {
    nodes: catalog,
    isLoading: catalogLoading,
    error: catalogError,
    refetch: refetchCatalog,
  } = useNodeCatalog();
  const router = useRouter();
  const {
    run,
    isLoading,
    error: readError,
    refetch,
    nodes,
    files,
    logs,
    logsError,
    graph,
    cancel,
    retry,
    resolveStep,
  } = useWorkflowRun(runId);
  const { version: runVersion } = useWorkflowVersion(id, run?.workflow_version_id ?? null);
  const { causing: legacyCause } = useCausingRun(
    run?.causing_run === undefined ? (run?.causation_run_id ?? null) : null,
  );
  const [resolving, setResolving] = useState<string | null>(null);
  const { can } = usePermissions();
  const inspectNode = useWorkflowEditorStore((state) => state.editNode);
  const load = useWorkflowEditorStore((state) => state.load);
  const seedGraph = useWorkflowEditorStore((state) => state.seedGraph);
  const teardown = useWorkflowEditorStore((state) => state.teardown);
  const mergeStepData = useWorkflowEditorStore((state) => state.mergeStepData);
  const setIterationData = useWorkflowEditorStore((state) => state.setIterationData);
  const seeded = useRef<string | null>(null);

  useEffect(() => {
    if (graph !== null && seeded.current !== runId) {
      seeded.current = runId;
      load({ workflowId: id, expectedRevision: 0 });
      seedGraph(graph);
    }
  }, [graph, runId, id, load, seedGraph]);
  useEffect(
    () => () => {
      teardown();
      seeded.current = null;
    },
    [teardown],
  );
  // What each step handed on in this run, for a step's Input and Output - per
  // loop iteration for a step opened from its row in the list.
  useEffect(() => {
    if (graph === null) return;
    mergeStepData(stepDataOf(runId, nodes));
    setIterationData(iterationDataOf(runId, nodes));
  }, [graph, runId, nodes, mergeStepData, setIterationData]);

  const summaries = useMemo(() => summarizeNodeRuns(nodes), [nodes]);
  const live = run !== null && !isRunTerminal(run.status);
  // Watched while it went: its failure shakes and its wires move. A run opened
  // once it had ended is drawn still.
  const [watched, setWatched] = useState(false);
  if (live && !watched) setWatched(true);
  const overlay = useMemo(() => ({ summaries, live, watched }), [summaries, live, watched]);
  const nameOf = (nodeId: string) => {
    const instance = graph?.nodes.find((node) => node.id === nodeId);
    const definition = catalog.find(
      (entry) =>
        entry.id === instance?.definition_id && entry.version === instance?.definition_version,
    );
    return nodeDisplayName(
      definition?.name ?? instance?.definition_id ?? nodeId,
      nodeId,
      false,
      instance?.label,
    );
  };

  const labelsOf = (nodeId: string) => {
    const instance = graph?.nodes.find((node) => node.id === nodeId);
    return instance === undefined
      ? new Map<string, string>()
      : outcomeLabels(
          instance,
          catalog.find(
            (entry) =>
              entry.id === instance.definition_id && entry.version === instance.definition_version,
          ),
        );
  };

  const loadError = workflowError ?? catalogError ?? readError;
  if (loadError) {
    return (
      <ErrorState
        description={getErrorMessage(loadError, errors)}
        cta={{
          label: common("retry"),
          onClick: () => {
            if (workflowError) void refetchWorkflow();
            if (catalogError) void refetchCatalog();
            if (readError) void refetch();
          },
        }}
      />
    );
  }

  // As the editor does, the canvas waits for the catalog its cards are drawn from.
  if (isLoading || catalogLoading || run === null || !workflow) {
    return <WorkflowRunLoading />;
  }

  // The typed `WorkflowError` the run recorded - its own words, never an exception's.
  const problem = run.error;
  const title = t("runTitle", { id: shortRunId(run.id) });
  const source =
    run.causing_run === undefined && legacyCause !== null
      ? { run_id: legacyCause.id, workflow_id: legacyCause.workflow_id }
      : run.causing_run;
  // An action call is inspected under its script in that loop iteration. It is not a canvas step.
  const stepKey = (row: WorkflowNodeRunRead) =>
    [row.node_instance_id, ...iterationOf(row)].join("/");
  const callsByStep = new Map<
    string,
    { row: WorkflowNodeRunRead; call: NonNullable<ReturnType<typeof pythonCallOf>> }[]
  >();
  const listed: WorkflowNodeRunRead[] = [];
  for (const row of stepsTaken(nodes)) {
    const call = pythonCallOf(row);
    if (call === null) listed.push(row);
    else {
      const key = stepKey(row);
      const calls = callsByStep.get(key) ?? [];
      calls.push({ row, call });
      callsByStep.set(key, calls);
    }
  }
  const stepsRun = listed.filter((node) => node.status === "succeeded").length;
  const resolvingNode = nodes.find((node) => node.id === resolving) ?? null;
  const resolvingInstance = graph?.nodes.find(
    (entry) => entry.id === resolvingNode?.node_instance_id,
  );
  const resolvingCall = resolvingNode && pythonCallOf(resolvingNode);
  const resolvedStep = resolvingNode
    ? runStepInstance(resolvingInstance, resolvingNode)
    : undefined;
  const resolvingDefinition = catalog.find(
    (entry) =>
      entry.id === resolvedStep?.definition_id &&
      entry.version === resolvedStep?.definition_version,
  );
  const replyControl = (row: WorkflowNodeRunRead) =>
    row.reply_expectation && (
      <ReplyExpectationControl
        runId={run.id}
        nodeRunId={row.id}
        value={row.reply_expectation}
        editable={
          live && run.can_cancel && (row.status === "waiting" || row.status === "needs_attention")
        }
      />
    );
  // A step that finished after the run had already stopped: its work happened.
  const finishedLate = (node: WorkflowNodeRunRead) =>
    node.status === "succeeded" &&
    run.ended_at !== null &&
    node.ended_at !== null &&
    Date.parse(node.ended_at) > Date.parse(run.ended_at);

  return (
    <div className={WORKFLOW_RUN_LAYOUT}>
      <PageHeader
        title={workflow?.name ?? title}
        description={run.mode === "test" ? t("runTestDescription") : t("runRealDescription")}
        breadcrumbs={[
          { label: t("title"), href: ROUTES.WORKFLOWS },
          { label: workflow?.name ?? t("title"), href: ROUTES.WORKFLOW_DETAIL(id) },
          { label: t("runsTitle"), href: ROUTES.WORKFLOW_RUNS(id) },
          { label: title },
        ]}
        badges={
          <>
            <WorkflowRunStatusBadge status={run.status} />
            <span data-tour="workflow-run-id" className="inline-flex">
              <RunIdentity runId={run.id} />
            </span>
            {runVersion && (
              <span className="text-muted-foreground text-xs">
                {t("statusLiveVersion", { version: runVersion.version })}
              </span>
            )}
            <span className="text-muted-foreground text-xs tabular-nums">
              {t("runSteps")} ·{" "}
              <span>{t("runStepsOf", { done: stepsRun, count: listed.length })}</span>
            </span>
            {run.started_at && (
              <span className="text-muted-foreground text-xs">
                {formatDateTime(run.started_at, locale)} ·{" "}
                <span className="sr-only">{t("runDuration")} </span>
                {formatRunDuration(run.started_at, run.ended_at, locale)}
              </span>
            )}
          </>
        }
        actions={
          <>
            {live && run.can_cancel && (
              <Button variant="outline" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                <Square className="h-4 w-4" />
                {t("cancelRun")}
              </Button>
            )}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  <Ellipsis aria-hidden />
                  {t("runMore")}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-1">
                {workflow.can_edit && nodes.some((node) => node.output !== null) && (
                  <Button variant="ghost" size="sm" className="w-full justify-start" asChild>
                    <Link href={`${ROUTES.WORKFLOW_DETAIL(id)}?debug=${runId}`}>
                      <Bug aria-hidden />
                      {t("runDebug")}
                    </Link>
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="w-full justify-start" asChild>
                  <Link
                    href={`${ROUTES.WORKFLOW_LOGS(id)}?run=${run.id}${run.mode === "test" ? "&test=1" : ""}`}
                  >
                    <ScrollText aria-hidden />
                    {t("runSeeInLogs")}
                  </Link>
                </Button>
                <p className="text-muted-foreground border-t px-2 pt-2 text-xs">
                  {t("runCost")} · {money.runCost(run.spent_cost, run.cost_is_partial, locale)}
                </p>
                {run.budget_limit !== null && (
                  <p className="text-muted-foreground px-2 text-xs">
                    {t("runBudget", { limit: run.budget_limit })}
                  </p>
                )}
              </PopoverContent>
            </Popover>
            {isRunRetryable(run.status) &&
              can(Perm.workflowsRun) &&
              (run.mode === "real" || workflow.can_edit) &&
              (run.status !== "cancelled" || run.can_cancel) && (
                <Button
                  disabled={retry.isPending}
                  onClick={() =>
                    retry.mutate(undefined, {
                      onSuccess: (started) =>
                        router.push(ROUTES.WORKFLOW_RUN_DETAIL(id, started.id)),
                    })
                  }
                >
                  <RotateCcw className="h-4 w-4" />
                  {t("runRetry")}
                </Button>
              )}
          </>
        }
      />

      <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <p>
          <RunSource run={run} reference={source} describeTrigger />
        </p>
        {run.trace_url && (
          <a
            href={run.trace_url}
            target="_blank"
            rel="noreferrer"
            className="text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
          >
            {runLabels("openTheTraceInLogfire")}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
        {run.retry_of_run_id !== null && run.causation_run_id !== null && (
          <p>
            <RunRetryReference workflowId={id} runId={run.retry_of_run_id} />
          </p>
        )}
      </div>

      {run.mode === "test" && (
        <p className="text-muted-foreground shrink-0 text-sm" role="note">
          {t(
            run.status === "succeeded" &&
              graph !== null &&
              graph.nodes.every((node) =>
                [
                  "trigger.manual",
                  "core.input",
                  "trigger.schedule",
                  "core.output",
                  "debug.echo",
                  "debug.relay",
                ].includes(node.definition_id),
              )
              ? "testSkeletonVerified"
              : "testVerificationScope",
          )}
        </p>
      )}

      {run.retry_of_run_id !== null && (
        <p className="text-muted-foreground text-sm">
          {t("runRetryOf")}{" "}
          <Link
            className="text-foreground underline underline-offset-4"
            href={ROUTES.WORKFLOW_RUN_DETAIL(id, run.retry_of_run_id)}
          >
            {t("runTitle", { id: shortNodeId(run.retry_of_run_id) })}
          </Link>
        </p>
      )}

      {problem && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>{problem.code}</AlertTitle>
          <AlertDescription>{problem.message}</AlertDescription>
        </Alert>
      )}

      {live && nodes.some((node) => node.status === "waiting") && (
        <WorkflowRunQuestions runId={run.id} />
      )}

      <div className={WORKFLOW_RUN_PANELS}>
        {/* Size containment: a long step list scrolls in its tab rather than
            growing the row, and the canvas beside it with it. */}
        {/* On a phone the whole flow fits the canvas as small chips, so the steps,
            their times and states come first and the graph is the overview below. */}
        <Tabs
          key={runId + initialTab}
          defaultValue={initialTab}
          className="bg-card flex min-h-0 flex-col overflow-hidden rounded-xl border max-sm:order-first lg:[contain:size]"
        >
          <div className="shrink-0 border-b px-3 pt-3">
            <TabsList>
              <TabsTrigger value="steps">{t("runStepList")}</TabsTrigger>
              <TabsTrigger value="output">{t("runOutput")}</TabsTrigger>
              {files.length > 0 && <TabsTrigger value="files">{t("runFiles")}</TabsTrigger>}
            </TabsList>
          </div>
          <TabsContent value="output" className="min-h-0 flex-1 overflow-auto p-4">
            {run.output ? (
              <RunAnswer output={run.output} />
            ) : (
              <p className="text-muted-foreground text-sm">
                {live ? t("runOutputPending") : t("runOutputNone")}
              </p>
            )}
          </TabsContent>
          {files.length > 0 && (
            <TabsContent value="files" className="min-h-0 flex-1 overflow-auto p-4">
              <RunFiles runId={run.id} files={files} />
            </TabsContent>
          )}
          <TabsContent value="steps" className="min-h-0 flex-1 overflow-auto p-4">
            {logsError !== null && (
              <p role="alert" className="text-destructive pb-2 text-xs">
                {t("runLogsFailed")}
              </p>
            )}
            <ul className="divide-border divide-y">
              {listed.map((node, index) => (
                <li key={node.id} className="space-y-0.5 py-2">
                  <button
                    type="button"
                    className="hover:bg-muted/50 focus-visible:ring-ring flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left outline-none focus-visible:ring-2"
                    onClick={() => inspectNode(node.node_instance_id, iterationOf(node))}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {nameOf(node.node_instance_id)}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs tabular-nums">
                        {formatRunDuration(node.started_at, node.ended_at, locale)}
                      </span>
                    </span>
                    <NodeRunStatusLabel
                      status={
                        callsByStep
                          .get(stepKey(node))
                          ?.reduce(
                            (current, { row }) => statusWithPythonCall(current, row.status),
                            node.status,
                          ) ?? node.status
                      }
                      switchedOff={
                        graph?.nodes.find((step) => step.id === node.node_instance_id)?.disabled ===
                        true
                      }
                    />
                  </button>
                  {(finishedLate(node) ||
                    (live && node.status === "needs_attention" && run.can_cancel)) && (
                    <div className="flex items-center justify-between gap-2">
                      {finishedLate(node) && (
                        <p className="text-muted-foreground text-xs">{t("runStepFinishedLate")}</p>
                      )}
                      {live && node.status === "needs_attention" && run.can_cancel && (
                        <Button size="sm" variant="outline" onClick={() => setResolving(node.id)}>
                          {t("runStepResolve")}
                        </Button>
                      )}
                    </div>
                  )}
                  {(node.scope_path.length > 0 || node.attempts > 1) && (
                    <p className="text-muted-foreground px-2 text-xs">
                      {node.scope_path.length > 0
                        ? t("runStepIteration", {
                            index: (node.scope_path[node.scope_path.length - 1]?.index ?? 0) + 1,
                          })
                        : ""}
                      {node.attempts > 1 ? ` · ${t("runAttempts", { count: node.attempts })}` : ""}
                    </p>
                  )}
                  {callsByStep.get(stepKey(node))?.map(({ row, call }) => (
                    <div key={row.id} className="space-y-2 border-l pl-3">
                      <NativeDisclosure>
                        <summary className="cursor-pointer space-x-2 text-sm">
                          <span>
                            {t("runPythonCall", { name: call.action, index: call.index + 1 })}
                          </span>
                          <NodeRunStatusLabel status={row.status} />
                        </summary>
                        {row.approval && (
                          <ApprovalVerdict approval={row.approval} output={row.output} />
                        )}
                        {row.output !== null && <JsonView value={row.output} />}
                        <CalledRun
                          config={runStepInstance(
                            graph?.nodes.find((entry) => entry.id === row.node_instance_id),
                            row,
                          )}
                          output={row.output}
                        />
                        {replyControl(row)}
                        {row.error && <StepProblem problem={row.error} />}
                      </NativeDisclosure>
                      {live && row.status === "needs_attention" && run.can_cancel && (
                        <Button size="sm" variant="outline" onClick={() => setResolving(row.id)}>
                          {t("runStepResolve")}
                        </Button>
                      )}
                    </div>
                  ))}
                  {replyControl(node)}
                  {node.error && <StepProblem problem={node.error} />}
                  <CalledRun
                    config={graph?.nodes.find((entry) => entry.id === node.node_instance_id)}
                    output={node.output}
                  />
                  {/* A step's lines are one list, under its first row - a loop's
                        iterations are rows of the same step. */}
                  {listed.findIndex((entry) => entry.node_instance_id === node.node_instance_id) ===
                    index && (
                    <StepLogs
                      entries={logs.filter(
                        (entry) => entry.node_instance_id === node.node_instance_id,
                      )}
                      labels={labelsOf(node.node_instance_id)}
                    />
                  )}
                </li>
              ))}
              <SetAsideSteps
                graph={graph}
                nameOf={nameOf}
                onInspect={(nodeId) => inspectNode(nodeId, [])}
              />
            </ul>
          </TabsContent>
        </Tabs>
        <div className="border-border bg-card min-h-[28rem] overflow-hidden rounded-xl border lg:min-h-0">
          {graph === null ? (
            <Skeleton className="h-full w-full" />
          ) : (
            <NodeRunOverlayProvider value={overlay}>
              <WorkflowCanvas workflow={workflow} catalog={catalog} readOnly />
            </NodeRunOverlayProvider>
          )}
          {graph !== null && (
            <NodeEditorDialog workflowId={id} catalog={catalog} readOnly runData />
          )}
        </div>
      </div>

      {resolvingNode?.status === "needs_attention" && resolvingInstance !== undefined && (
        <StepAttentionDialog
          node={resolvingNode}
          stepName={resolvingCall?.action ?? nameOf(resolvingNode.node_instance_id)}
          definition={resolvingDefinition}
          routesErrors={routesErrors(resolvingInstance)}
          inLoop={iterationOf(resolvingNode).length > 0}
          open
          busy={resolveStep.isPending}
          onOpenChange={(open) => {
            if (!open) setResolving(null);
          }}
          onResolve={(choice) =>
            resolveStep.mutate(
              { nodeRunId: resolvingNode.id, choice },
              { onSuccess: () => setResolving(null) },
            )
          }
        />
      )}
    </div>
  );
}

/** For a child call, use the action and resource pins from this run's graph, not today's draft. */
function runStepInstance(
  parent: NodeInstance | undefined,
  row: WorkflowNodeRunRead,
): NodeInstance | undefined {
  const call = pythonCallOf(row);
  if (!parent || !call) return parent;
  const actions = parent.config.actions;
  const binding = isRecord(actions) ? actions[call.action] : undefined;
  if (!isRecord(binding) || typeof binding.type !== "string") return undefined;
  return {
    ...parent,
    definition_id: binding.type,
    definition_version: typeof binding.version === "number" ? binding.version : 1,
    config: isRecord(binding.config) ? binding.config : {},
  };
}

/** A Run a workflow step's link to the run it started, once it has one. */
function CalledRun({
  config,
  output,
}: {
  config: NodeInstance | undefined;
  output: Record<string, unknown> | null;
}) {
  const t = useTranslations("pages.workflows");
  const workflowId = config?.config["workflow_id"];
  const called = output?.["run_id"];
  if (
    config?.definition_id !== "workflow.run" ||
    typeof workflowId !== "string" ||
    typeof called !== "string"
  ) {
    return null;
  }
  return (
    <Link
      className="text-xs underline underline-offset-4"
      href={ROUTES.WORKFLOW_RUN_DETAIL(workflowId, called)}
    >
      {t("runOpenCalled", { id: shortRunId(called) })}
    </Link>
  );
}

/** A step's recorded `WorkflowError`, as its code and its own sentence. */
function StepProblem({ problem }: { problem: { code: string; message: string } }) {
  return (
    <p className="text-destructive text-xs">
      {problem.code}: {problem.message}
    </p>
  );
}
