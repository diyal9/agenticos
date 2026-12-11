"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Play } from "lucide-react";
import { Button, Spinner } from "@/components/ui";
import { useWorkflowRuns } from "@/hooks/use-workflow-runs";
import { useNodeDebugSamples, useNodeDebugSession } from "@/hooks/use-node-debug-session";
import { nodeDebugConfigSignature } from "@/lib/workflows/debug-session";
import { ApiError, fieldProblems, getErrorMessage } from "@/lib/api-error";
import { ROUTES } from "@/lib/constants";
import { type DirectStepTest, useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import type { NodeContractProps } from "./node-data-contract";
import { NodeDebugResult } from "./node-debug-result";
import { NodeDebugInputForm } from "./node-debug-input-form";
import { NodeDebugSources } from "./node-debug-sources";
import { mappedNodeInput, nodeInputFields } from "./node-input-samples";
import { debugInputControls, fillMissingDebugInput, parseDebugInput } from "./debug-input-model";
import { debugInputProblems, debugProblemKind, normalizedDebugField } from "./node-debug-problems";

export function NodeDebugForm({
  node,
  graph,
  workflowId,
  definition,
  onEditConfig,
}: NodeContractProps & { workflowId: string; onEditConfig?: () => void }) {
  const t = useTranslations("workflows.nodeDebug");
  const tw = useTranslations("workflows");
  const errors = useTranslations("errors");
  const debug = useNodeDebugSession(workflowId, node.id);
  const samples = useNodeDebugSamples(workflowId, debug.session.sourceRunId, node.id);
  const saving = useWorkflowEditorStore((state) => state.isDirty);
  const storedCurrent = useWorkflowEditorStore((state) => state.directTests[node.id]);
  const owner = useAuthStore((state) =>
    state.isAuthenticated ? (state.sessionOwnerId ?? state.user?.id) : null,
  );
  const generation = useAuthStore((state) => state.sessionGeneration);
  const orgId = useOrgStore((state) => state.activeOrgId);
  const scope = JSON.stringify([owner, generation, orgId, workflowId, node.id]);
  const current = storedCurrent?.debugScope === scope ? storedCurrent : undefined;
  const { start } = useWorkflowRuns(workflowId, true, { startFeedback: "inline" });
  const [attempted, setAttempted] = useState(false);
  const [focusField, setFocusField] = useState<string>();
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [refusedSource, setRefusedSource] = useState<string | null>(null);
  const sourceRefused =
    samples.refused ||
    (refusedSource !== null &&
      (!debug.session.sourceRunId || refusedSource === samples.selectedRunId));
  const [replaceRequested, setReplaceRequested] = useState(false);
  if (samples.refused && (refusedSource !== (samples.selectedRunId ?? "") || !historyUnavailable)) {
    setRefusedSource(samples.selectedRunId ?? "");
    setHistoryUnavailable(true);
  }
  const fields = nodeInputFields(definition, node, graph, samples.data);
  const incomplete =
    !samples.stepInput &&
    fields.some(
      (field) =>
        field.mappingIssue !== undefined ||
        (field.required && field.sample === undefined) ||
        field.sources.some((item) => item.sample === undefined),
    );
  const sample = samples.stepInput ?? mappedNodeInput(fields);
  const canPrefill =
    !sourceRefused &&
    !samples.isLoading &&
    !samples.error &&
    !incomplete &&
    ((samples.stepInput !== null && samples.stepInput !== undefined) ||
      Object.keys(sample).length > 0);
  const text = samples.refused
    ? "{}"
    : (debug.session.inputText ?? JSON.stringify(canPrefill ? sample : {}, null, 2));
  const input = parseDebugInput(text);
  const fieldDrafts = samples.refused ? {} : (debug.session.fieldDrafts ?? {});
  const pending = current?.status.kind === "pending";
  const failure = current?.status.kind === "error" ? current.status.cause : null;
  const serverProblems = failure ? fieldProblems(failure) : [];
  const localProblems = attempted && input ? debugInputProblems(definition, input) : {};
  const problems: Record<string, string> = Object.fromEntries([
    ...Object.entries(localProblems).map(([field, kind]) => [field, t(kind)]),
    ...serverProblems.map((problem) => [
      normalizedDebugField(problem.field),
      t(debugProblemKind(problem.message)),
    ]),
  ]);
  const result =
    current?.status.kind === "run"
      ? {
          runId: current.status.id,
          input: current.input,
          revision: current.revision,
          configSignature:
            debug.session.result?.runId === current.status.id
              ? debug.session.result.configSignature
              : "",
        }
      : debug.session.result;
  const uncertain = Boolean(debug.session.submission && !pending && !result);
  const record = (value: DirectStepTest | undefined) =>
    useWorkflowEditorStore.setState((state) => ({
      directTests: { ...state.directTests, [node.id]: value },
    }));
  useEffect(() => {
    if (storedCurrent && storedCurrent.debugScope !== scope) {
      useWorkflowEditorStore.setState((state) => ({
        directTests: { ...state.directTests, [node.id]: undefined },
      }));
    }
  }, [scope, node.id, storedCurrent]);
  const focusProblem = (field: string) => {
    const available = debugInputControls(fields).some(
      (control) => control.path.join(".") === field,
    );
    debug.setInputMode(available ? "fields" : "json");
    setFocusField(available ? field : "input");
  };
  useEffect(() => {
    if (samples.refused && debug.session.sourceRunId) debug.clear();
  }, [samples.refused, debug]);
  useEffect(() => {
    if (
      debug.hydrated &&
      !sourceRefused &&
      debug.session.sourceRunId === undefined &&
      samples.selectedRunId !== null &&
      !samples.isLoading &&
      !samples.error
    )
      debug.setSourceRunId(samples.selectedRunId);
  }, [debug, samples.selectedRunId, samples.isLoading, samples.error, sourceRefused]);
  useEffect(() => {
    if (debug.hydrated && debug.session.inputText === undefined && canPrefill) {
      debug.setInputText(text);
      if (samples.selectedRunId)
        debug.setInputOrigin({
          kind: samples.run?.tested_step ? "run" : "preview",
          runId: samples.selectedRunId,
        });
    }
  }, [debug, canPrefill, text, samples.selectedRunId, samples.run?.tested_step]);
  const edit = (value: string) => {
    debug.setInputText(value);
    debug.setInputOrigin({ kind: "manual" });
    setAttempted(false);
    setHistoryUnavailable(false);
    if (current?.status.kind === "error") record(undefined);
  };
  const applySample = (missingOnly: boolean) => {
    const value = missingOnly && input ? fillMissingDebugInput(input, sample) : sample;
    debug.setFieldDrafts({});
    edit(JSON.stringify(value, null, 2));
    if (!missingOnly && samples.selectedRunId)
      debug.setInputOrigin({
        kind: samples.run?.tested_step ? "run" : "preview",
        runId: samples.selectedRunId,
      });
    setReplaceRequested(false);
  };
  const submit = async (retryInput?: Record<string, unknown>) => {
    const submittedInput = retryInput ?? input;
    if (retryInput && result) debug.setInputOrigin({ kind: "run", runId: result.runId });
    setAttempted(true);
    if (!submittedInput || (!retryInput && Object.keys(fieldDrafts).length > 0)) return;
    const invalid = debugInputProblems(definition, submittedInput);
    if (Object.keys(invalid).length > 0) {
      if (retryInput) {
        debug.setInputText(JSON.stringify(retryInput, null, 2));
        debug.setFieldDrafts({});
        debug.clearResult();
        record(undefined);
      }
      focusProblem(Object.keys(invalid)[0]!);
      return;
    }
    const editor = useWorkflowEditorStore.getState();
    if (editor.directTests[node.id]?.status.kind === "pending" || editor.isDirty || uncertain)
      return;
    const snapshot = {
      input: submittedInput,
      revision: editor.expectedRevision,
      debugScope: scope,
    };
    const request: DirectStepTest = { ...snapshot, status: { kind: "pending" } };
    const configSignature = nodeDebugConfigSignature(node, graph);
    record(request);
    debug.setInputText(JSON.stringify(submittedInput, null, 2));
    debug.setFieldDrafts({});
    debug.clearResult();
    debug.setSubmission({ startedAt: new Date().toISOString() });
    const ownsRequest = () => {
      const auth = useAuthStore.getState();
      const activeOwner = auth.isAuthenticated ? (auth.sessionOwnerId ?? auth.user?.id) : null;
      const currentEditor = useWorkflowEditorStore.getState();
      return (
        activeOwner === owner &&
        auth.sessionGeneration === generation &&
        useOrgStore.getState().activeOrgId === orgId &&
        currentEditor.workflowId === workflowId &&
        currentEditor.directTests[node.id] === request
      );
    };
    try {
      const run = await start.mutateAsync({
        workflow_id: workflowId,
        mode: "test",
        step: { node_id: node.id, input: submittedInput },
      });
      if (ownsRequest()) {
        record({ ...snapshot, status: { kind: "run", id: run.id } });
        debug.setResult({ ...snapshot, runId: run.id, configSignature });
        editor.watchRun(run.id, node.id);
      }
    } catch (cause) {
      if (ownsRequest()) {
        record({
          ...snapshot,
          status: {
            kind: "error",
            cause: cause instanceof Error ? cause : new Error(String(cause)),
          },
        });
        // A transport failure cannot prove that admission did not happen.
        if (
          fieldProblems(cause).length > 0 ||
          (cause instanceof ApiError && cause.status >= 400 && cause.status < 500)
        )
          debug.setSubmission(undefined);
      }
    }
  };
  const sourceBar = (
    <NodeDebugSources
      samples={samples}
      onSource={(id) => {
        setRefusedSource(null);
        debug.setSourceRunId(id);
        setReplaceRequested(false);
      }}
      disabled={Boolean(pending)}
      view="input"
      inputOrigin={debug.session.inputOrigin}
      resultRunId={result?.runId}
    />
  );
  if (result)
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="shrink-0">{sourceBar}</div>
        <NodeDebugResult
          {...result}
          workflowId={workflowId}
          node={node}
          graph={graph}
          definition={definition}
          mappedSample={canPrefill ? sample : undefined}
          onEditConfig={onEditConfig}
          retryDisabled={saving || Boolean(pending) || uncertain || !debug.hydrated}
          onRetry={(value) => void submit(value)}
          onUnavailable={() => {
            debug.clear();
            record(undefined);
            setHistoryUnavailable(true);
          }}
          onAgain={(next, focus) => {
            debug.setInputText(JSON.stringify(next ?? result.input, null, 2));
            debug.setFieldDrafts({});
            debug.setInputOrigin({ kind: "run", runId: result.runId });
            debug.clearResult();
            debug.setInputMode("fields");
            record(undefined);
            setAttempted(false);
            setFocusField(focus);
          }}
        />
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-1 py-3" data-debug-scroll>
        {sourceBar}
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{tw("stepInput")}</h3>
          <p className="text-muted-foreground text-xs leading-relaxed">{t("isolated")}</p>
        </div>
        {definition.id !== "core.output" && (
          <p
            role="note"
            className="text-muted-foreground border-border border-l-2 pl-3 text-xs leading-relaxed"
          >
            {t(definition.id === "ai.prompt" ? "modelEffect" : "codeEffect")}
          </p>
        )}
        {!debug.persistent && debug.hydrated && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("memoryOnly")}
          </p>
        )}
        {historyUnavailable && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("historyUnavailable")}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {t(debug.session.inputText === undefined && canPrefill ? "sample" : "manualInputHint")}
        </p>
        {incomplete && <p className="text-muted-foreground text-xs">{t("incomplete")}</p>}
        <NodeDebugInputForm
          fields={fields}
          text={text}
          mode={debug.session.inputMode ?? "fields"}
          fieldDrafts={fieldDrafts}
          problems={problems}
          disabled={Boolean(pending)}
          focusField={focusField}
          onInputText={edit}
          onMode={debug.setInputMode}
          onFieldDrafts={(drafts) => {
            debug.setFieldDrafts(drafts);
            if (Object.keys(drafts).length > 0) debug.setInputOrigin({ kind: "manual" });
          }}
        />
        <div className="space-y-3 border-t pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={pending || !canPrefill}
              onClick={() =>
                debug.session.inputText !== undefined &&
                debug.session.inputText !== JSON.stringify(sample, null, 2)
                  ? setReplaceRequested(true)
                  : applySample(false)
              }
            >
              {t("useMapped")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending || !canPrefill || input === null}
              onClick={() => applySample(true)}
            >
              {t("fillMissing")}
            </Button>
          </div>
          {replaceRequested && (
            <div role="alert" className="space-y-2 rounded-md border p-3 text-xs">
              <p>{t("replaceSampleConfirm")}</p>
              <Button size="sm" onClick={() => applySample(false)}>
                {t("replaceInput")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setReplaceRequested(false)}>
                {t("keepInput")}
              </Button>
            </div>
          )}
        </div>
        {attempted && !input && (
          <p role="alert" className="text-destructive text-xs">
            {tw("stepPinNotObject")}
          </p>
        )}
        {Object.keys(problems).length > 0 && (
          <div role="alert" className="space-y-1 text-xs">
            <p className="text-destructive">{t("inputRejected")}</p>
            {Object.entries(problems).map(([field, message]) => (
              <button
                key={field}
                className="text-destructive block text-left underline underline-offset-2"
                onClick={() => {
                  focusProblem(field);
                }}
              >
                <code>{field}</code> · {message}
              </button>
            ))}
          </div>
        )}
        {failure && serverProblems.length === 0 && (
          <p role="alert" className="text-destructive text-xs">
            {getErrorMessage(failure, errors)}
          </p>
        )}
        {serverProblems.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer">{t("rawDetails")}</summary>
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap">
              {JSON.stringify(serverProblems, null, 2)}
            </pre>
          </details>
        )}
        {uncertain && (
          <aside role="status" className="space-y-2 rounded-lg border p-3 text-xs">
            <p>{t("submissionUnknown")}</p>
            <Link href={ROUTES.WORKFLOW_RUNS(workflowId)} className="underline">
              {t("checkRuns")}
            </Link>
            <Button size="sm" variant="outline" onClick={() => debug.setSubmission(undefined)}>
              {t("submissionReviewed")}
            </Button>
          </aside>
        )}
      </div>
      <footer
        className="bg-card flex shrink-0 flex-wrap items-center gap-3 border-t px-1 py-3"
        data-debug-actions
      >
        <Button
          type="button"
          size="sm"
          className="min-h-11 max-sm:w-full"
          onClick={() => void submit()}
          disabled={
            saving ||
            Boolean(pending) ||
            uncertain ||
            !debug.hydrated ||
            Object.keys(fieldDrafts).length > 0
          }
        >
          {pending ? <Spinner /> : <Play />}
          {t("execute")}
        </Button>
        <span className="text-muted-foreground text-xs">
          {saving ? tw("publishSaving") : t("onlySelected")}
        </span>
      </footer>
    </div>
  );
}
