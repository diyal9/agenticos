"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Label, Textarea } from "@/components/ui";
import { useLangfusePrompt } from "@/hooks/use-langfuse-prompt";
import { getErrorMessage } from "@/lib/api-error";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import type { NodeInstance } from "@/lib/workflows/types";

export function LangfusePrompt({ workflowId, node }: { workflowId: string; node: NodeInstance }) {
  const t = useTranslations("workflows.langfuse");
  const errors = useTranslations("errors");
  const resolve = useLangfusePrompt(workflowId, node.id);
  const [name, setName] = useState("");
  const [version, setVersion] = useState("1");
  const [variables, setVariables] = useState("{}");
  const [validation, setValidation] = useState(false);
  const [changed, setChanged] = useState(false);
  const snapshot = node.config.langfuse_prompt as { name?: string; version?: number } | undefined;

  function pin() {
    let values: Record<string, string>;
    try {
      const parsed: unknown = JSON.parse(variables);
      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed) ||
        Object.values(parsed).some((value) => typeof value !== "string")
      )
        throw new Error();
      values = parsed as Record<string, string>;
    } catch {
      setValidation(true);
      return;
    }
    setValidation(false);
    setChanged(false);
    const original = node.config.instructions;
    const generation = useWorkflowEditorStore.getState().generation;
    resolve.mutate(
      { name: name.trim(), version: Number(version), variables: values },
      {
        onSuccess: (prompt) => {
          const store = useWorkflowEditorStore.getState();
          const current = store.graph?.nodes.find((item) => item.id === node.id);
          if (
            store.workflowId !== workflowId ||
            store.generation !== generation ||
            !current ||
            current.config.instructions !== original
          ) {
            setChanged(true);
            return;
          }
          store.updateNodeConfig(node.id, {
            ...current.config,
            instructions: prompt.text,
            langfuse_prompt: prompt,
          });
        },
      },
    );
  }

  return (
    <section className="space-y-3 border-t pt-4">
      <p className="text-sm font-medium">{t("title")}</p>
      {snapshot && (
        <p className="text-muted-foreground text-xs">
          {t("pinned", { name: snapshot.name ?? "", version: snapshot.version ?? 0 })}
        </p>
      )}
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <div className="space-y-1">
          <Label htmlFor="langfuse-name">{t("name")}</Label>
          <Input
            id="langfuse-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="langfuse-version">{t("version")}</Label>
          <Input
            id="langfuse-version"
            type="number"
            min={1}
            step={1}
            value={version}
            onChange={(event) => setVersion(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="langfuse-variables">{t("variables")}</Label>
        <Textarea
          id="langfuse-variables"
          value={variables}
          onChange={(event) => setVariables(event.target.value)}
        />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={
          resolve.isPending ||
          !name.trim() ||
          !Number.isInteger(Number(version)) ||
          Number(version) < 1
        }
        onClick={pin}
      >
        {t("pin")}
      </Button>
      {validation && (
        <p role="alert" className="text-destructive text-xs">
          {t("invalidVariables")}
        </p>
      )}
      {changed && (
        <p role="alert" className="text-destructive text-xs">
          {t("changed")}
        </p>
      )}
      {resolve.error && (
        <p role="alert" className="text-destructive text-xs">
          {getErrorMessage(resolve.error, errors)}
        </p>
      )}
    </section>
  );
}
