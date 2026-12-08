"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@/components/ui";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import type { FlowNode } from "@/lib/project-flow-api";
import { buildPlaytest } from "@/lib/project-flow-items";

type Playtest = NonNullable<ReturnType<typeof buildPlaytest>>;

export function DevicePlaytest({
  playtest,
  node,
  canRecord,
  recording,
  onRecordingChange,
  save,
  onSelect,
}: {
  playtest: Playtest;
  node: FlowNode;
  canRecord: boolean;
  recording: boolean;
  onRecordingChange: (open: boolean) => void;
  save: ReturnType<typeof useProjectFlow>["addDeliverable"];
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("projects.production");
  const common = useTranslations("common");
  const [passed, setPassed] = useState(true);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  return (
    <section aria-label={t("h5.title")} className="mb-4 space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold">{t("h5.title")}</h4>
            <Badge
              variant={
                playtest.status === "passed"
                  ? "success"
                  : playtest.status === "issue"
                    ? "warning"
                    : "secondary"
              }
            >
              {t(`h5.status.${playtest.status}`)}
            </Badge>
          </div>
        </div>
        <Button
          asChild
          size="sm"
          className="pointer-coarse:min-h-11"
          variant={canRecord && !recording && playtest.status !== "passed" ? "default" : "outline"}
        >
          <a
            href={playtest.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              onRecordingChange(canRecord);
              setSaved(false);
            }}
          >
            <Play aria-hidden className="size-4" />
            {t("h5.play")}
          </a>
        </Button>
      </div>
      {playtest.previews.length > 1 && (
        <label className="block text-xs">
          {t("h5.previewVersion")}
          <select
            className="bg-background ms-2 rounded border p-1"
            value={playtest.preview.id}
            onChange={(e) => onSelect(e.target.value)}
          >
            {playtest.previews.map((item) => (
              <option key={item.id} value={item.id}>
                {item.version}
              </option>
            ))}
          </select>
        </label>
      )}
      {recording && canRecord ? (
        <form
          className="space-y-2 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim() || save.isPending) return;
            save.mutate(
              {
                nodeKey: node.key,
                data: {
                  kind: passed ? "h5_passed" : "h5_issue",
                  version: new Date().toISOString(),
                  summary: note.trim(),
                  reference_url: null,
                  external_task_id: playtest.preview.id,
                  input_versions: playtest.preview.input_versions,
                  expected_node_revision: node.revision,
                },
              },
              {
                onSuccess: () => {
                  setNote("");
                  onRecordingChange(false);
                  setSaved(true);
                },
              },
            );
          }}
        >
          <label className="block text-sm">
            {t("h5.result")}
            <select
              className="bg-background ms-2 rounded-md border p-1"
              value={passed ? "passed" : "issue"}
              onChange={(e) => setPassed(e.target.value === "passed")}
            >
              <option value="passed">{t("h5.status.passed")}</option>
              <option value="issue">{t("h5.status.issue")}</option>
            </select>
          </label>
          <Textarea
            aria-label={t("h5.observation")}
            placeholder={t("h5.observation")}
            value={note}
            maxLength={5000}
            required
            onChange={(e) => setNote(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={!note.trim() || save.isPending}>
            {t("h5.record")}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => onRecordingChange(false)}
          >
            {common("cancel")}
          </Button>
        </form>
      ) : (
        playtest.note && (
          <details
            className="text-muted-foreground text-sm"
            key={playtest.status}
            open={playtest.status === "issue"}
          >
            <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-2">
              {t("h5.result")}
            </summary>
            <p className="mt-2 max-w-prose break-words whitespace-pre-wrap">{playtest.note}</p>
          </details>
        )
      )}
      {saved && (
        <p role="status" className="text-xs">
          {t("h5.saved")}
        </p>
      )}
    </section>
  );
}
