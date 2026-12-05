"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button, Input, Textarea } from "@/components/ui";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import type { DeliverableVersion, FlowNode, ReviewDecision } from "@/lib/project-flow-api";
import { inputFields, signed, signoffFor } from "@/lib/project-flow-items";

type Actions = ReturnType<typeof useProjectFlow>;
type Props = {
  node: FlowNode;
  nodes: FlowNode[];
  actions: Actions;
  kind: string;
  onClose: () => void;
  onSaved: (versionId: string) => void;
  onSelectKind: (kind: string) => void;
  sourceId: string | null;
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
}: Props) {
  const t = useTranslations("projects.production");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [task, setTask] = useState("");
  const [summary, setSummary] = useState("");
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [legacy, setLegacy] = useState(new Set<string>());
  const fields = inputFields(node, nodes, legacy);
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
              external_task_id: task.trim() || null,
              summary: summary.trim() || null,
              source_message_id: sourceId,
              expected_node_revision: node.revision,
              input_versions: Object.fromEntries(
                fields.filter((f) => inputs[f.key]).map((f) => [f.key, inputs[f.key] ?? ""]),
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
        <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className="block text-xs">
        {t("taskReference")}
        <Input value={task} maxLength={200} onChange={(e) => setTask(e.target.value)} />
      </label>
      {node.required_inputs.map((key) => {
        const source = nodes.find((n) => n.key === key)!;
        if (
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
            value={inputs[f.key] ?? ""}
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
            actions.addDeliverable.isPending || !label.trim() || fields.some((f) => !inputs[f.key])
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
    terminal === "overall" ? (["overall", "gameplay", "art", "performance"] as const) : [terminal];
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
              {t("acceptCandidate")}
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
