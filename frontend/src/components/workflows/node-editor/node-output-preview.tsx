"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui";
import { MarkdownContent } from "@/components/chat/markdown-content";
import { DataView } from "./data-view";

export function NodeOutputPreview({ value }: { value: Record<string, unknown> }) {
  const t = useTranslations("workflows.nodeDebug");
  const [raw, setRaw] = useState(false);
  const prose =
    typeof value.text === "string"
      ? value.text
      : typeof value.result === "string"
        ? value.result
        : null;
  return (
    <div className="space-y-2">
      <div className="flex gap-1" role="group" aria-label={t("outputView")}>
        <Button
          size="sm"
          variant={!raw ? "secondary" : "ghost"}
          aria-pressed={!raw}
          onClick={() => setRaw(false)}
        >
          {t("preview")}
        </Button>
        <Button
          size="sm"
          variant={raw ? "secondary" : "ghost"}
          aria-pressed={raw}
          onClick={() => setRaw(true)}
        >
          {t("rawJson")}
        </Button>
      </div>
      {raw ? (
        <pre className="bg-muted max-h-80 overflow-auto rounded-lg p-3 text-xs break-all whitespace-pre-wrap">
          {JSON.stringify(value, null, 2)}
        </pre>
      ) : prose !== null ? (
        <div className="bg-muted/40 max-h-96 overflow-auto rounded-lg border p-3 text-sm">
          <MarkdownContent content={prose} inertImages />
        </div>
      ) : (
        <DataView value={value} />
      )}
      {!raw && typeof value.stdout === "string" && value.stdout.length > 0 && (
        <details>
          <summary className="text-muted-foreground cursor-pointer text-xs">
            {t("standardOutput")}
          </summary>
          <pre className="max-h-40 overflow-auto text-xs whitespace-pre-wrap">{value.stdout}</pre>
        </details>
      )}
    </div>
  );
}
