"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Textarea } from "@/components/ui";
import { useFileActions } from "@/hooks/use-file-content";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import type { DeliverableVersion, FlowNode, ReviewDecision } from "@/lib/project-flow-api";
import { inputFields, signed, signoffFor } from "@/lib/project-flow-items";
import { workspaceFileAccess } from "@/lib/workspace-files";

type Actions = ReturnType<typeof useProjectFlow>;

export function CandidateReference({
  projectId,
  version,
}: {
  projectId: string;
  version: DeliverableVersion;
}) {
  const t = useTranslations("projects.production");
  if (!version.reference_url) return null;
  const url = URL.canParse(version.reference_url, "https://project.invalid")
    ? new URL(version.reference_url, "https://project.invalid")
    : null;
  const path = url?.searchParams.get("path");
  if (
    version.kind === "playable" &&
    url?.pathname.endsWith(`/projects/${projectId}/files/raw`) &&
    path &&
    /^prototype-[a-f0-9]{64}\.zip$/.test(path)
  ) {
    return (
      <ProjectArchiveDownload projectId={projectId} path={path} label={t("openPlayableZip")} />
    );
  }
  if (
    version.kind === "build" &&
    version.source === "workbench" &&
    url?.pathname === `/api/projects/${projectId}/files/raw` &&
    path &&
    /^workbench-builds\/agenticos-[a-f0-9-]{32,36}\/[a-f0-9]{64}\.zip$/.test(path)
  ) {
    return <ProjectArchiveDownload projectId={projectId} path={path} label={t("openBuildZip")} />;
  }
  if (
    version.kind === "install_package" &&
    url?.pathname === `/api/projects/${projectId}/files/raw` &&
    path &&
    /^device-builds\/agenticos-[a-f0-9-]{32,36}\/[a-f0-9]{64}\.apk$/.test(path)
  ) {
    return <ProjectArchiveDownload projectId={projectId} path={path} label={t("openDeviceApk")} />;
  }
  return (
    <a
      className="text-primary block underline"
      href={version.reference_url}
      target="_blank"
      rel="noreferrer"
    >
      {t("openCandidate")}
    </a>
  );
}

function ProjectArchiveDownload({
  projectId,
  path,
  label,
}: {
  projectId: string;
  path: string;
  label: string;
}) {
  const { download, error } = useFileActions(
    workspaceFileAccess({ kind: "project", id: projectId }, path),
  );
  return (
    <div>
      <Button variant="link" size="sm" className="h-auto p-0" onClick={download}>
        {label}
      </Button>
      {error && (
        <p className="text-destructive mt-1 text-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

type Props = {
  node: FlowNode;
  nodes: FlowNode[];
  actions: Actions;
  kind: string;
  onClose: () => void;
  onSaved: (versionId: string) => void;
  onSelectKind: (kind: string) => void;
  sourceId: string | null;
  playableId?: string;
  buildTaskId?: string;
};

export function RegisterDelivery({
  node,
  nodes,
  actions,
  kind,
  onClose,
  sourceId,
  onSelectKind,
  onSaved,
  playableId,
  buildTaskId,
}: Props) {
  const t = useTranslations("projects.production");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [task, setTask] = useState("");
  const [summary, setSummary] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [legacy, setLegacy] = useState(new Set<string>());
  const fields = inputFields(node, nodes, legacy).map((field) =>
    playableId && field.key === "prototype/playable"
      ? { ...field, versions: field.versions.filter((version) => version.id === playableId) }
      : buildTaskId && field.stage === "production"
        ? {
            ...field,
            versions: field.versions.filter(
              (version) =>
                version.source === "workbench" && version.external_task_id === buildTaskId,
            ),
          }
        : field,
  );
  const selectedInputs = Object.fromEntries(
    fields.map((field) => {
      const selected = inputs[field.key];
      if (selected && field.versions.some((version) => version.id === selected)) {
        return [field.key, selected];
      }
      return [
        field.key,
        (playableId || buildTaskId) && field.versions.length === 1
          ? (field.versions[0]?.id ?? "")
          : "",
      ];
    }),
  );
  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!label.trim()) return;
        actions.addDeliverable.mutate(
          {
            nodeKey: node.key,
            data: {
              kind,
              version: label.trim(),
              reference_url: url.trim() || null,
              external_task_id:
                kind === "h5_preview" && buildTaskId ? buildTaskId : task.trim() || null,
              summary: summary.trim() || null,
              source_message_id: sourceId,
              expected_node_revision: node.revision,
              input_versions: Object.fromEntries(
                Object.entries(selectedInputs).filter(([, id]) => id),
              ),
            },
          },
          {
            onSuccess: (flow) => {
              const saved = flow.nodes
                .find((n) => n.id === node.id)
                ?.deliverables.find((v) => v.kind === kind && v.version === label.trim());
              if (saved) onSaved(saved.id);
              else onClose();
            },
          },
        );
      }}
    >
      <h4 className="text-sm font-semibold">{t("registerCandidate")}</h4>
      <label className="block text-xs">
        {t("deliveryItem")}
        <select
          className="bg-background mt-1 w-full rounded-md border p-2"
          value={kind}
          onChange={(e) => onSelectKind(e.target.value)}
        >
          {node.required_outputs.map((key) => (
            <option key={key} value={key}>
              {t(`items.${key}`)}
            </option>
          ))}
          {node.key === "device" && buildTaskId && (
            <option value="h5_preview">{t("h5.previewVersion")}</option>
          )}
        </select>
      </label>
      {sourceId && <p className="text-primary text-xs">{t("messageAttached")}</p>}
      <label className="block text-xs">
        {t("versionLabel")}
        <Input required maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <label className="block text-xs">
        {t("summaryLabel")}
        <Textarea maxLength={5000} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </label>
      <label className="block text-xs">
        {t("referenceLabel")}
        <Input
          type="url"
          required={kind === "h5_preview"}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="block text-xs">
        {t("taskReference")}
        <Input
          value={kind === "h5_preview" && buildTaskId ? buildTaskId : task}
          disabled={kind === "h5_preview" && !!buildTaskId}
          maxLength={200}
          onChange={(e) => setTask(e.target.value)}
        />
      </label>
      {node.required_inputs.map((key) => {
        const source = nodes.find((n) => n.key === key)!;
        if (
          (playableId && key === "prototype") ||
          (buildTaskId && key === "production") ||
          !source.deliverables.some((v) => v.legacy_whole_node && signed(v)) ||
          !source.required_outputs.every((k) =>
            source.deliverables.some((v) => !v.legacy_whole_node && v.kind === k && signed(v)),
          )
        )
          return null;
        return (
          <label key={key} className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={legacy.has(key)}
              onChange={(e) =>
                setLegacy((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(key);
                  else next.delete(key);
                  return next;
                })
              }
            />
            {t("useLegacy", { stage: t(`stages.${key}`) })}
          </label>
        );
      })}
      {fields.map((f) => (
        <label key={f.key} className="block text-xs">
          {t(`stages.${f.stage}`)} · {f.kind ? t(`items.${f.kind}`) : t("legacyItem")}
          <select
            className="bg-background mt-1 w-full rounded-md border p-2"
            required
            value={selectedInputs[f.key] ?? ""}
            disabled={
              (!!playableId && f.key === "prototype/playable") ||
              (!!buildTaskId && f.stage === "production")
            }
            onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })}
          >
            <option value="">{t("chooseInput")}</option>
            {f.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.version}
              </option>
            ))}
          </select>
        </label>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          disabled={
            actions.addDeliverable.isPending ||
            !label.trim() ||
            fields.some((f) => !selectedInputs[f.key])
          }
        >
          {t("register")}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onClose}>
          {t("closeForm")}
        </Button>
      </div>
    </form>
  );
}

export function DeliveryReview({
  version,
  node,
  actions,
}: {
  version: DeliverableVersion;
  node: FlowNode;
  actions: Actions;
}) {
  const t = useTranslations("projects.production");
  const terminal = signoffFor(version);
  const [aspect, setAspect] = useState<ReviewDecision["dimension"]>(terminal);
  const [note, setNote] = useState("");
  const reasons = version.decisions;
  if (signed(version)) return null;
  const options =
    version.kind !== "playable" && terminal === "overall"
      ? (["overall", "gameplay", "art", "performance"] as const)
      : [terminal];
  const submit = (verdict: ReviewDecision["verdict"]) =>
    actions.decide.mutate(
      {
        nodeKey: node.key,
        deliverableId: version.id,
        data: {
          dimension: aspect,
          verdict,
          note: note.trim(),
          expected_node_revision: node.revision,
        },
      },
      { onSuccess: () => setNote("") },
    );
  const needsAspects =
    node.key === "review" &&
    version.legacy_whole_node &&
    !["art", "gameplay"].every((d) =>
      reasons.some((r) => r.dimension === d && r.verdict === "accepted"),
    );
  return (
    <div className="space-y-2 border-t pt-3">
      {options.length > 1 && (
        <label className="block text-xs">
          {t("reviewDimension")}
          <select
            value={aspect}
            className="bg-background mt-1 w-full rounded-md border p-2"
            onChange={(e) => setAspect(e.target.value as typeof aspect)}
          >
            {options.map((k) => (
              <option value={k} key={k}>
                {t(`dimension.${k}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {reasons.some((r) => r.dimension === aspect) ? (
        <p className="text-muted-foreground text-xs">{t("alreadyDecided")}</p>
      ) : (
        <>
          <Textarea
            aria-label={t("reviewNote")}
            placeholder={t("reviewNote")}
            maxLength={5000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={
                actions.decide.isPending ||
                (aspect === terminal &&
                  (needsAspects || reasons.some((r) => r.verdict === "returned")))
              }
              onClick={() => submit("accepted")}
            >
              {t(version.kind === "playable" ? "signPlayable" : "acceptCandidate")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={actions.decide.isPending || !note.trim()}
              onClick={() => submit("returned")}
            >
              {t("returnCandidate")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
