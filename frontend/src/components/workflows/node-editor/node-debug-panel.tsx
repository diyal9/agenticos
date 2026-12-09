"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Play } from "lucide-react";
import { Button, Spinner, Textarea } from "@/components/ui";
import { useWorkflowRuns } from "@/hooks/use-workflow-runs";
import { fieldProblems, getErrorMessage } from "@/lib/api-error";
import { isInsideALoop } from "@/lib/workflows/step-data";
import { outputRefs, parseBindingFieldPath } from "@/lib/workflows/types";
import { type DirectStepTest, useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { isRecord } from "../property-panel/schema-model";
import type { NodeContractProps } from "./node-data-contract";
import { NodeDebugResult } from "./node-debug-result";
import { mappedNodeInput, nodeInputFields } from "./node-input-samples";

const DIRECT_STEPS = new Set(["ai.prompt", "code.python.simple", "core.output"]);

function unavailable({ node, graph, definition }: NodeContractProps) {
  if (node.disabled) return "disabled";
  if (
    isInsideALoop(graph, node.id) ||
    node.scope_id ||
    node.definition_id.startsWith("trigger.") ||
    definition.kind !== "action"
  )
    return "control";
  if (definition.effect_kind === "write") return "write";
  if (!DIRECT_STEPS.has(definition.id)) return "unsupported";
  const config = definition.config_schema?.properties;
  const input = definition.input_schema?.properties;
  if (
    isRecord(config) &&
    graph.bindings.some((binding) => {
      const [field] = parseBindingFieldPath(binding.target_field);
      return (
        binding.target_node_id === node.id &&
        field !== undefined &&
        Object.hasOwn(config, field) &&
        !(isRecord(input) && Object.hasOwn(input, field)) &&
        outputRefs(binding.source).length > 0
      );
    })
  )
    return "boundConfig";
  return null;
}

type Props = NodeContractProps & { workflowId: string };
export function NodeDebugPanel(props: Props & { canDebug: boolean }) {
  const t = useTranslations("workflows.nodeDebug");
  const status = useWorkflowEditorStore((state) => state.directTests[props.node.id]?.status.kind);
  const tracking = status === "pending" || status === "run";
  const reason = !props.canDebug ? "permission" : tracking ? null : unavailable(props);
  return reason ? (
    <p role="note" className="text-muted-foreground rounded-md border p-3 text-sm">
      {t(reason)}
    </p>
  ) : (
    <DebugForm {...props} />
  );
}

function DebugForm({ node, graph, workflowId, definition }: Props) {
  const t = useTranslations("workflows.nodeDebug");
  const tw = useTranslations("workflows");
  const errors = useTranslations("errors");
  const data = useWorkflowEditorStore((state) => state.stepData);
  const saving = useWorkflowEditorStore((state) => state.isDirty);
  const current = useWorkflowEditorStore((state) => state.directTests[node.id]);
  const { start } = useWorkflowRuns(workflowId, true, { startFeedback: "inline" });
  const fields = nodeInputFields(definition, node, graph, data);
  const incomplete = fields.some(
    (field) =>
      (field.required && field.sample === undefined) ||
      field.sources.some((item) => item.sample === undefined),
  );
  const sample = mappedNodeInput(fields);
  const canPrefill = !incomplete && Object.keys(sample).length > 0;
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? JSON.stringify(current?.input ?? (canPrefill ? sample : {}), null, 2);
  const [invalid, setInvalid] = useState(false);
  const record = (value: DirectStepTest | undefined) => {
    useWorkflowEditorStore.setState((state) => ({
      directTests: { ...state.directTests, [node.id]: value },
    }));
  };
  const edit = (value: string) => {
    setDraft(value);
    setInvalid(false);
    if (current?.status.kind === "error") record(undefined);
  };
  const submit = async () => {
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      setInvalid(true);
      return;
    }
    if (!isRecord(input)) {
      setInvalid(true);
      return;
    }
    const editor = useWorkflowEditorStore.getState();
    if (editor.directTests[node.id]?.status.kind === "pending") return;
    const snapshot = { input, revision: editor.expectedRevision };
    const request: DirectStepTest = { ...snapshot, status: { kind: "pending" } };
    record(request);
    // Loading another workflow or restoring a draft clears the request. A failed
    // restore only advances the autosave generation; the same node still owns its run.
    const ownsRequest = () => useWorkflowEditorStore.getState().directTests[node.id] === request;
    try {
      const run = await start.mutateAsync({
        workflow_id: workflowId,
        mode: "test",
        step: { node_id: node.id, input },
      });
      if (ownsRequest()) {
        record({ ...snapshot, status: { kind: "run", id: run.id } });
        editor.watchRun(run.id, node.id);
      }
    } catch (cause) {
      if (ownsRequest())
        record({
          ...snapshot,
          status: {
            kind: "error",
            cause: cause instanceof Error ? cause : new Error(String(cause)),
          },
        });
    }
  };
  const pending = current?.status.kind === "pending";
  const failure = current?.status.kind === "error" ? current.status.cause : null;
  if (current?.status.kind === "run")
    return (
      <NodeDebugResult
        runId={current.status.id}
        input={current.input}
        nodeId={node.id}
        revision={current.revision}
        onAgain={() => {
          setDraft(JSON.stringify(current.input, null, 2));
          record(undefined);
        }}
      />
    );
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-xs">{t("isolated")}</p>
      {definition.id !== "core.output" && (
        <p
          role="note"
          className="rounded-md border border-amber-300/60 bg-amber-50/40 px-3 py-2 text-xs dark:bg-amber-950/20"
        >
          {t(definition.id === "ai.prompt" ? "modelEffect" : "codeEffect")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <label htmlFor={"debug-input-" + node.id} className="text-sm font-medium">
          {t("handlerInput")}
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending || !canPrefill}
          onClick={() => edit(JSON.stringify(sample, null, 2))}
        >
          {t("useMapped")}
        </Button>
      </div>
      {incomplete ? (
        <p className="text-muted-foreground text-xs">{t("incomplete")}</p>
      ) : (
        canPrefill &&
        draft === null &&
        !current && <p className="text-muted-foreground text-xs">{t("sample")}</p>
      )}
      <Textarea
        id={"debug-input-" + node.id}
        dir="ltr"
        className="min-h-32 font-mono text-xs"
        value={text}
        disabled={pending}
        aria-invalid={invalid}
        onChange={(event) => edit(event.target.value)}
      />
      {invalid && (
        <p role="alert" className="text-destructive text-xs">
          {tw("stepPinNotObject")}
        </p>
      )}
      {failure && (
        <div role="alert" className="text-destructive space-y-1 text-xs">
          <p>{getErrorMessage(failure, errors)}</p>
          {fieldProblems(failure).map((p, i) => (
            <p key={i}>
              {p.field} · {p.message}
            </p>
          ))}
        </div>
      )}
      <Button type="button" size="sm" onClick={submit} disabled={saving || pending}>
        {pending ? <Spinner /> : <Play />}
        {t("execute")}
      </Button>
      {saving && (
        <p role="status" className="text-muted-foreground text-xs">
          {tw("publishSaving")}
        </p>
      )}
    </div>
  );
}
