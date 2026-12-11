"use client";

import { useLocale, useTranslations } from "next-intl";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui";
import type { NodeDebugSession } from "@/lib/workflows/debug-session";
import type { useNodeDebugSamples } from "@/hooks/use-node-debug-session";

export function NodeDebugSources({
  samples,
  onSource,
  disabled,
  inputOrigin,
  resultRunId,
  view = "mapping",
}: {
  samples: ReturnType<typeof useNodeDebugSamples>;
  onSource: (id: string) => void;
  disabled: boolean;
  inputOrigin?: NodeDebugSession["inputOrigin"];
  resultRunId?: string;
  view?: "mapping" | "input";
}) {
  const t = useTranslations("workflows.nodeDebug");
  const page = useTranslations("pages.workflows");
  const locale = useLocale();
  const label = (run: (typeof samples.runs)[number]) => {
    const time = run.created_at ?? run.started_at;
    return [
      run.id.slice(0, 8),
      t(run.tested_step ? "singleStepSample" : "wholeRunSample"),
      page(run.mode === "real" ? "runModeReal" : "runModeTest"),
      page(`runStatus.${run.status}`),
      time ? new Date(time).toLocaleString(locale) : "—",
    ].join(" · ");
  };
  return (
    <section className="space-y-2 border-b pb-4" aria-label={t("sampleSource")}>
      <p className="text-xs font-medium">{t("sampleSource")}</p>
      {samples.runs.length > 0 ? (
        <Select
          value={samples.selectedRunId ?? undefined}
          onValueChange={onSource}
          disabled={disabled}
        >
          <SelectTrigger
            aria-label={t("chooseSample")}
            className="min-h-10 w-full [&>span]:min-w-0 [&>span]:truncate"
          >
            <SelectValue placeholder={t("chooseSample")} />
          </SelectTrigger>
          <SelectContent>
            {samples.runs.map((run) => (
              <SelectItem key={run.id} value={run.id}>
                {label(run)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <p className="text-muted-foreground text-xs">
          {t(samples.isLoading ? "loadingSample" : "noRunSamples")}
        </p>
      )}
      <p className="text-muted-foreground text-xs leading-relaxed">{t("mappingPreviewOnly")}</p>
      {samples.run?.tested_step && <p className="text-xs">{t("singleStepSampleHint")}</p>}
      <p className="text-xs" data-input-origin>
        {resultRunId
          ? t("actualInputOrigin", { run: resultRunId.slice(0, 8) })
          : view === "mapping"
            ? t("mappingPreview")
            : inputOrigin?.kind === "preview"
              ? t("mappedInputOrigin", { run: inputOrigin.runId.slice(0, 8) })
              : inputOrigin?.kind === "run"
                ? t("sampleInputOrigin", { run: inputOrigin.runId.slice(0, 8) })
                : t("manualInputOrigin")}
      </p>
      {samples.hasMore && (
        <Button
          size="sm"
          variant="ghost"
          disabled={samples.loadingMore}
          onClick={() => void samples.loadMore()}
        >
          {t("moreSamples")}
        </Button>
      )}
      {samples.error && (
        <div role="alert" className="space-y-1 text-xs">
          <p>{t(samples.refused ? "sampleUnavailable" : "sampleReadFailed")}</p>
          <Button size="sm" variant="outline" onClick={() => void samples.refetch()}>
            {t("retryRead")}
          </Button>
        </div>
      )}
    </section>
  );
}
