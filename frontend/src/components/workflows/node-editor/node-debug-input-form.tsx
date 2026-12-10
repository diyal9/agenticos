"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { Button, Textarea } from "@/components/ui";
import type { NodeInputField } from "./node-input-samples";
import {
  debugFieldKind,
  debugInputControls,
  debugInputValue,
  parseDebugInput,
  withDebugInputValue,
} from "./debug-input-model";

interface Props {
  fields: NodeInputField[];
  text: string;
  mode: "fields" | "json";
  fieldDrafts: Record<string, string>;
  problems: Record<string, string>;
  disabled: boolean;
  focusField?: string;
  onInputText: (text: string) => void;
  onMode: (mode: "fields" | "json") => void;
  onFieldDrafts: (drafts: Record<string, string>) => void;
}

export function NodeDebugInputForm({
  fields,
  text,
  mode,
  fieldDrafts,
  problems,
  disabled,
  focusField,
  onInputText,
  onMode,
  onFieldDrafts,
}: Props) {
  const t = useTranslations("workflows.nodeDebug");
  const input = parseDebugInput(text);
  const controls = debugInputControls(fields);
  const malformedParent =
    input !== null &&
    controls.some(
      (control) =>
        control.path.length > 1 &&
        Object.hasOwn(input, control.path[0]!) &&
        (typeof input[control.path[0]!] !== "object" ||
          input[control.path[0]!] === null ||
          Array.isArray(input[control.path[0]!])),
    );
  useEffect(() => {
    if (!focusField) return;
    document
      .querySelector<HTMLElement>(`[data-debug-field="${CSS.escape(focusField)}"] textarea`)
      ?.focus();
  }, [focusField, mode]);
  const edit = (path: string[], raw: string, json: boolean) => {
    const key = path.join(".");
    const drafts = { ...fieldDrafts };
    if (json) {
      try {
        const value: unknown = JSON.parse(raw);
        delete drafts[key];
        onFieldDrafts(drafts);
        onInputText(JSON.stringify(withDebugInputValue(input ?? {}, path, value), null, 2));
      } catch {
        onFieldDrafts({ ...drafts, [key]: raw });
      }
    } else {
      delete drafts[key];
      onFieldDrafts(drafts);
      onInputText(JSON.stringify(withDebugInputValue(input ?? {}, path, raw), null, 2));
    }
  };
  return (
    <div className="space-y-3">
      <div
        role="group"
        aria-label={t("inputView")}
        className="bg-muted/50 inline-flex max-w-full gap-1 rounded-lg p-1"
      >
        <Button
          size="sm"
          variant={mode === "fields" ? "secondary" : "ghost"}
          aria-pressed={mode === "fields"}
          disabled={disabled || input === null || malformedParent || controls.length === 0}
          onClick={() => onMode("fields")}
        >
          {t("fieldView")}
        </Button>
        <Button
          size="sm"
          variant={mode === "json" ? "secondary" : "ghost"}
          aria-pressed={mode === "json"}
          disabled={disabled || Object.keys(fieldDrafts).length > 0}
          onClick={() => onMode("json")}
        >
          {t("advancedJson")}
        </Button>
      </div>
      {mode === "json" || input === null || malformedParent || controls.length === 0 ? (
        <div data-debug-field="input">
          <Textarea
            aria-label={t("handlerInput")}
            dir="ltr"
            className="bg-background field-sizing-fixed h-56 max-h-80 resize-y font-mono text-xs leading-relaxed"
            disabled={disabled}
            value={text}
            aria-invalid={input === null}
            onChange={(event) => onInputText(event.target.value)}
          />
        </div>
      ) : (
        controls.map((control) => {
          const key = control.path.join(".");
          const value = debugInputValue(input, control.path);
          const kind = debugFieldKind(control);
          const raw =
            fieldDrafts[key] ??
            (value === undefined
              ? ""
              : kind === "text" && typeof value === "string"
                ? value
                : JSON.stringify(value, null, 2));
          const problem = Object.hasOwn(fieldDrafts, key) ? t("fieldJsonInvalid") : problems[key];
          return (
            <div key={key} data-debug-field={key} className="space-y-2">
              <label
                htmlFor={`debug-field-${key}`}
                className="flex items-center justify-between gap-2 text-xs font-medium"
              >
                <code>{key}</code>
                <span className="text-muted-foreground">
                  {t(
                    control.required === undefined
                      ? "bindingRequirementUnknown"
                      : control.required
                        ? "required"
                        : "optional",
                  )}
                </span>
              </label>
              <Textarea
                id={`debug-field-${key}`}
                aria-label={key}
                dir={kind === "json" ? "ltr" : undefined}
                className={
                  kind === "json"
                    ? "bg-background field-sizing-fixed h-40 max-h-64 resize-y font-mono text-xs leading-relaxed"
                    : "bg-background field-sizing-fixed min-h-24 resize-y text-sm leading-relaxed"
                }
                value={raw}
                disabled={disabled}
                aria-invalid={Boolean(problem)}
                aria-describedby={problem ? `debug-problem-${key}` : undefined}
                onChange={(event) => edit(control.path, event.target.value, kind === "json")}
              />
              {problem && (
                <p role="alert" id={`debug-problem-${key}`} className="text-destructive text-xs">
                  {problem}
                </p>
              )}
            </div>
          );
        })
      )}
      {Object.keys(fieldDrafts).length > 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          {t("finishFieldJson")}
        </p>
      )}
    </div>
  );
}
