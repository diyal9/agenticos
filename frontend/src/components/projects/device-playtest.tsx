"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge, Button, Textarea } from "@/components/ui";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import type { DeliverableVersion, FlowNode } from "@/lib/project-flow-api";
import { buildPlaytest } from "@/lib/project-flow-items";
import { CandidateReference } from "./flow-delivery";

type Playtest = NonNullable<ReturnType<typeof buildPlaytest>>;

export function DevicePlaytest({
  playtest,
  projectId,
  build,
  node,
  owner,
  deviceComplete,
  canRecord,
  save,
  onSelect,
}: {
  playtest: Playtest;
  projectId: string;
  build: DeliverableVersion;
  node: FlowNode;
  owner: string;
  deviceComplete: boolean;
  canRecord: boolean;
  save: ReturnType<typeof useProjectFlow>["addDeliverable"];
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("projects.production");
  const [recording, setRecording] = useState(false);
  const [passed, setPassed] = useState(true);
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);
  const signer = build.decisions.find((d) => d.dimension === "overall" && d.verdict === "accepted");
  return (
    <section aria-label={t("h5.title")} className="mb-4 space-y-3 rounded-lg border p-4">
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
          <p className="text-sm">{t("deviceBuildVersion", { version: build.version })}</p>
          {signer?.reviewer_name && (
            <p className="text-muted-foreground text-xs">
              {t("h5.signedBy", { name: signer.reviewer_name })}
            </p>
          )}
        </div>
        <Button asChild size="sm">
          <a
            href={playtest.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              setRecording(canRecord);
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
                  setRecording(false);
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
        </form>
      ) : (
        playtest.note && (
          <p
            className="text-muted-foreground line-clamp-3 text-sm whitespace-pre-wrap"
            title={playtest.note}
          >
            {playtest.note}
          </p>
        )
      )}
      {saved && (
        <p role="status" className="text-xs">
          {t("h5.saved")}
        </p>
      )}
      <details className="text-muted-foreground text-xs">
        <summary className="cursor-pointer">{t("deviceBuildSource")}</summary>
        <CandidateReference projectId={projectId} version={build} />
      </details>
      <p className="text-muted-foreground border-t pt-2 text-xs">
        {t(deviceComplete ? "h5.deviceDone" : "h5.devicePending")} ·{" "}
        {t("deviceAssignee", { owner })}
      </p>
    </section>
  );
}
