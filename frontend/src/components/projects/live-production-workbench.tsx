"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  CheckCircle2,
  Circle,
  LockKeyhole,
  RotateCcw,
  MessageSquare,
  PackageCheck,
  Play,
} from "lucide-react";
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { FlowNodeChat } from "./flow-node-chat";
import { MilestoneExecution } from "./milestone-execution";
import { DeliveryReview, RegisterDelivery } from "./flow-delivery";
import type { useProjectFlow } from "@/hooks/use-project-flow";
import type { DeliverableVersion, FlowNode, ProjectFlow } from "@/lib/project-flow-api";
import { complete, nextMilestone, signed, statusFor } from "@/lib/project-flow-items";
import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { Project } from "@/types/projects";

type Actions = ReturnType<typeof useProjectFlow>;
type Panel = "work" | "flow" | "outputs";
const marks = {
  accepted: CheckCircle2,
  returned: RotateCcw,
  blocked: LockKeyhole,
  attention: Circle,
};

function locate(node: string, kind?: string, version?: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("node", node);
  if (kind) url.searchParams.set("item", kind);
  else url.searchParams.delete("item");
  if (version) url.searchParams.set("version", version);
  else url.searchParams.delete("version");
  if (url.href !== location.href) history.pushState(null, "", url);
}

export function LiveProductionWorkbench({
  project,
  flow,
  actions,
}: {
  project: Project;
  flow: ProjectFlow;
  actions: Actions;
}) {
  const t = useTranslations("projects.production");
  const params = useSearchParams();
  const [panel, setPanel] = useState<Panel>(() => (params.has("version") ? "outputs" : "work"));
  const [filter, setFilter] = useState<"all" | "attention" | "blocked">("all");
  const [drafts] = useState(() => new Map<string, string>());
  const requestedNode = params.get("node");
  const node = flow.nodes.find((n) => n.key === requestedNode) ?? nextMilestone(flow.nodes);
  useEffect(() => {
    const key = `project-milestone:${project.id}`;
    try {
      if (requestedNode && node?.key === requestedNode) {
        localStorage.setItem(key, requestedNode);
      } else if (!requestedNode) {
        const previous = localStorage.getItem(key);
        if (
          previous &&
          previous !== node?.key &&
          flow.nodes.some((entry) => entry.key === previous)
        ) {
          const url = new URL(location.href);
          url.searchParams.set("node", previous);
          history.replaceState(null, "", url);
        }
      }
    } catch {
      // A browser with storage disabled can still follow the current milestone.
    }
  }, [flow.nodes, node?.key, project.id, requestedNode]);
  if (!node) return null;
  const done = flow.nodes.filter(complete).length;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto pb-3">
      <header className="bg-card rounded-xl border p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("workspaceTitle")}</h2>
          <span className="bg-muted rounded-full px-3 py-1 text-xs">
            {t("progress", { done, total: flow.nodes.length })}
          </span>
        </div>
        <div className="bg-muted mt-3 h-1.5 overflow-hidden rounded-full">
          <div
            className="bg-primary h-full"
            style={{ width: `${(done / flow.nodes.length) * 100}%` }}
          />
        </div>
      </header>
      <div className="flex gap-1 lg:hidden">
        {(["flow", "work", "outputs"] as const).map((p) => (
          <Button
            key={p}
            size="sm"
            variant={p === panel ? "secondary" : "ghost"}
            aria-pressed={p === panel}
            onClick={() => setPanel(p)}
          >
            {t(p === "flow" ? "flow" : p === "work" ? "nodeDiscussion" : "deliverables")}
          </Button>
        ))}
      </div>
      <div className="grid min-h-0 items-start gap-3 lg:grid-cols-[minmax(10rem,.65fr)_minmax(0,1.8fr)_minmax(14rem,1fr)]">
        <nav
          aria-label={t("flow")}
          className={cn(
            "bg-card rounded-xl border p-3 lg:sticky lg:top-0 lg:block lg:max-h-[calc(100dvh-19rem)] lg:overflow-y-auto",
            panel !== "flow" && "hidden",
          )}
        >
          <h3 className="px-2 text-sm font-semibold">{t("flow")}</h3>
          <div className="my-3 flex flex-wrap gap-1">
            {(["all", "attention", "blocked"] as const).map((f) => (
              <button
                type="button"
                key={f}
                aria-pressed={f === filter}
                onClick={() => setFilter(f)}
                className={cn(
                  "rounded-md px-2 py-1 text-xs",
                  f === filter ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                )}
              >
                {t(`filter.${f}`)}
              </button>
            ))}
          </div>
          {flow.nodes.map((n) => {
            const status = statusFor(n, flow.nodes),
              Icon = marks[status];
            if (
              filter !== "all" &&
              status !== filter &&
              !(filter === "attention" && status === "returned")
            )
              return null;
            return (
              <button
                key={n.id}
                aria-current={n.id === node.id ? "step" : undefined}
                onClick={() => {
                  locate(n.key);
                  setPanel("work");
                }}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md border-s-2 border-transparent px-2 py-2.5 text-left text-sm transition-colors",
                  n.id === node.id
                    ? "border-s-primary bg-primary/8 font-semibold"
                    : "hover:bg-muted",
                )}
              >
                <Icon
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0",
                    status === "accepted" && "text-success",
                    status === "blocked" && "text-muted-foreground",
                    status === "returned" && "text-destructive",
                  )}
                />
                <span className="flex-1">{t(`stages.${n.key}`)}</span>
                <small className="text-muted-foreground">{t(`status.${status}`)}</small>
              </button>
            );
          })}
        </nav>
        <NodeWorkspace
          key={node.id}
          {...{ node, flow, project, actions, panel, setPanel, drafts }}
          selectedKind={params.get("item")}
          selectedVersion={params.get("version")}
        />
      </div>
    </div>
  );
}

function NodeWorkspace({
  node,
  flow,
  project,
  actions,
  panel,
  setPanel,
  drafts,
  selectedKind,
  selectedVersion,
}: {
  node: FlowNode;
  flow: ProjectFlow;
  project: Project;
  actions: Actions;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  drafts: Map<string, string>;
  selectedKind: string | null;
  selectedVersion: string | null;
}) {
  const t = useTranslations("projects.production");
  const [draft] = useState(() => ({
    read: () => drafts.get(node.id) ?? "",
    write: (text: string) => {
      drafts.set(node.id, text);
    },
  }));
  const [registering, setRegistering] = useState(false);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; visit: number } | null>(null);
  const [workTab, setWorkTab] = useState("discussion");
  const sidebar = useRef<HTMLElement>(null);
  const groupOf = (v: DeliverableVersion) => (v.legacy_whole_node ? "_legacy" : v.kind);
  const kinds = Array.from(new Set([...node.required_outputs, ...node.deliverables.map(groupOf)]));
  const label = (kind: string) =>
    kind === "_legacy"
      ? t("legacyItem")
      : node.required_outputs.includes(kind)
        ? t(`items.${kind}`)
        : kind;
  const picked = node.deliverables.find((v) => v.id === selectedVersion);
  const lastVersion = node.deliverables.at(-1);
  const kind = picked
    ? groupOf(picked)
    : selectedKind && kinds.includes(selectedKind)
      ? selectedKind
      : lastVersion
        ? groupOf(lastVersion)
        : (kinds[0] ?? "");
  const versions = node.deliverables.filter((v) => groupOf(v) === kind).toReversed();
  const candidate = picked ?? versions[0];
  const taskReference = candidate?.external_task_id?.trim() ?? "";
  const taskUrl =
    /^https?:\/\//i.test(taskReference) && URL.canParse(taskReference) ? taskReference : null;
  const missing = node.required_inputs.filter(
    (key) => !flow.nodes.some((n) => n.key === key && complete(n)),
  );
  const openVersion = (v: DeliverableVersion) => {
    locate(node.key, groupOf(v), v.id);
    setPanel("outputs");
    setRegistering(false);
    sidebar.current?.scrollIntoView({ block: "nearest" });
  };
  const openForm = (id: string | null) => {
    if (!node.required_outputs.includes(kind)) locate(node.key, node.required_outputs[0]);
    setSourceId(id);
    setRegistering(true);
    setPanel("outputs");
    sidebar.current?.scrollIntoView({ block: "nearest" });
  };
  const activity = node.deliverables
    .flatMap((v) => v.decisions.map((d) => ({ v, d })))
    .sort((a, b) => b.d.created_at.localeCompare(a.d.created_at));
  const isExecutionNode = node.key === "prototype" || node.key === "production";
  const nodeStatus = statusFor(node, flow.nodes);
  const missingInput = missing[0];
  const releasable = [
    ...new Map(node.deliverables.map((item) => [groupOf(item), item])).values(),
  ].find(
    (item) =>
      (item.legacy_whole_node || node.required_outputs.includes(item.kind)) &&
      !node.deliverables.some((version) => groupOf(version) === groupOf(item) && signed(version)),
  );
  const nextNode = nextMilestone(flow.nodes.filter((entry) => !complete(entry)));
  const nextAction = missingInput
    ? {
        label: t("viewRequiredInputs"),
        detail: t("blockedBy", { names: missing.map((key) => t(`stages.${key}`)).join("、") }),
        open: () => {
          locate(missingInput);
          setPanel("outputs");
        },
      }
    : nodeStatus === "accepted" && nextNode
      ? {
          label: t("advanceMilestone"),
          detail: t(`stages.${nextNode.key}`),
          open: () => {
            locate(nextNode.key);
            setPanel("work");
          },
        }
      : nodeStatus !== "accepted" && releasable
        ? {
            label: t("inspectCandidate"),
            detail: `${label(groupOf(releasable))} · ${releasable.version}`,
            open: () => openVersion(releasable),
          }
        : nodeStatus !== "accepted" && isExecutionNode
          ? {
              label: t("openMilestoneExecution"),
              detail: t(`execution.${node.key}`),
              open: () => setWorkTab("execution"),
            }
          : nodeStatus !== "accepted" && project.can_use
            ? {
                label: t("registerCandidate"),
                detail: t("prepareDelivery"),
                open: () => openForm(null),
              }
            : null;
  return (
    <>
      <section
        aria-label={t("nodeDiscussion")}
        className={cn(
          "bg-card min-w-0 space-y-3 rounded-xl border p-4 lg:block",
          panel !== "work" && "hidden",
        )}
      >
        <div>
          <div className="text-muted-foreground text-xs">{project.name}</div>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold tracking-tight">{t(`stages.${node.key}`)}</h3>
            <span className="bg-muted text-muted-foreground rounded-md px-2 py-0.5 text-xs">
              {t(`status.${nodeStatus}`)}
            </span>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">{t(`guidance.${node.key}`)}</p>
        </div>
        {nextAction && (
          <div className="border-primary/15 bg-primary/5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
            <div>
              <h4 className="text-xs font-semibold">{t("nextAction")}</h4>
              <p className="text-muted-foreground mt-0.5 text-xs">{nextAction.detail}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={nextAction.open}>
              {nextAction.label}
            </Button>
          </div>
        )}
        <Tabs value={workTab} onValueChange={setWorkTab}>
          {isExecutionNode && (
            <TabsList aria-label={t("activityHeading")} className="mb-3 w-full justify-start">
              <TabsTrigger value="discussion" className="gap-1.5">
                <MessageSquare className="size-3.5" aria-hidden />
                {t("discussionTab")}
              </TabsTrigger>
              <TabsTrigger value="execution" className="gap-1.5">
                <Play className="size-3.5" aria-hidden />
                {t("executionTab")}
              </TabsTrigger>
            </TabsList>
          )}
          {isExecutionNode && (
            <TabsContent
              value="execution"
              forceMount
              className="space-y-3 data-[state=inactive]:hidden"
            >
              <MilestoneExecution
                node={node}
                flow={flow}
                canStart={node.key === "production" ? project.can_edit : project.can_use}
                blocked={missing.length > 0}
                readDiscussionDraft={draft.read}
                onViewOutput={(taskId) => {
                  const output = node.deliverables.findLast(
                    (item) => item.external_task_id === taskId,
                  );
                  if (output) openVersion(output);
                }}
              />
              <div className="border-t pt-3 text-sm">
                <h4 className="font-medium">{t("professionalWorkspace")}</h4>
                <p className="text-muted-foreground my-1 text-xs">
                  {t(node.key === "prototype" ? "prototypeHint" : "workbenchHint")}
                </p>
                {taskUrl && (
                  <Button asChild size="sm" className="mr-2">
                    <a href={taskUrl} target="_blank" rel="noreferrer">
                      {t(node.key === "prototype" ? "continuePrototype" : "continueEngineering")}
                    </a>
                  </Button>
                )}
                <Button asChild size="sm" variant="outline">
                  <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=apps`}>
                    {t("openApps")}
                  </Link>
                </Button>
              </div>
            </TabsContent>
          )}
          <TabsContent
            value="discussion"
            forceMount
            className="space-y-3 data-[state=inactive]:hidden"
          >
            <h4 className="flex items-center gap-2 text-sm font-semibold">
              <MessageSquare className="size-4" />
              {t("continueDiscussion")}
            </h4>
            <p className="text-muted-foreground text-xs">{t("discussionHint")}</p>
            {node.conversation_id ? (
              <FlowNodeChat
                node={node}
                agentId={project.default_agent_id}
                draft={draft}
                canUse={project.can_use}
                onRegister={openForm}
                onPreview={openVersion}
                target={target}
              />
            ) : (
              <div className="bg-muted/40 rounded-lg border p-4">
                <p className="text-muted-foreground text-sm">{t("firstMessage")}</p>
                {project.can_use && (
                  <Button
                    size="sm"
                    className="mt-3"
                    disabled={actions.openDiscussion.isPending}
                    onClick={() =>
                      actions.openDiscussion.mutate({
                        nodeKey: node.key,
                        title: t(`stages.${node.key}`),
                      })
                    }
                  >
                    {t("startNodeChat")}
                  </Button>
                )}
              </div>
            )}
            {activity.length > 0 && (
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer text-sm font-medium">
                  {t("reviewLog", { count: activity.length })}
                </summary>
                {activity.map(({ v, d }) => (
                  <button
                    className="hover:bg-muted mt-2 block w-full rounded p-2 text-left text-xs"
                    key={d.id}
                    onClick={() => openVersion(v)}
                  >
                    <span className="font-medium">
                      {label(groupOf(v))} · {v.version} · {t(`dimension.${d.dimension}`)} ·{" "}
                      {t(`status.${d.verdict}`)}
                    </span>
                    {d.note && <span className="mt-1 block whitespace-pre-wrap">{d.note}</span>}
                  </button>
                ))}
              </details>
            )}
          </TabsContent>
        </Tabs>
      </section>
      <aside
        ref={sidebar}
        aria-label={t("deliverables")}
        className={cn(
          "bg-card min-w-0 space-y-3 rounded-xl border p-4 lg:sticky lg:top-0 lg:block lg:max-h-[calc(100dvh-19rem)] lg:overflow-y-auto",
          panel !== "outputs" && "hidden",
        )}
      >
        <h3 className="flex items-center gap-2 font-semibold">
          <PackageCheck className="size-4" />
          {t("deliverables")}
        </h3>
        {kinds.map((k) => {
          const list = node.deliverables.filter((v) => groupOf(v) === k);
          const latest = list.at(-1);
          const status = latest
            ? signed(latest)
              ? "accepted"
              : latest.decisions.some((d) => d.verdict === "returned")
                ? "returned"
                : "attention"
            : "missing";
          return (
            <button
              key={k}
              aria-pressed={k === kind}
              onClick={() => {
                locate(node.key, k);
                setRegistering(false);
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm",
                k === kind && "border-primary/40 bg-primary/5",
              )}
            >
              {label(k)}
              <small className="text-muted-foreground">
                {status === "missing" ? t("missingItem") : t(`status.${status}`)}
              </small>
            </button>
          );
        })}
        {candidate && (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <label className="block text-xs">
              {t("versionLabel")}
              <select
                className="bg-background mt-1 w-full rounded-md border p-2"
                value={candidate.id}
                onChange={(e) => {
                  locate(node.key, kind, e.target.value);
                  setRegistering(false);
                }}
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.version}
                  </option>
                ))}
              </select>
            </label>
            {candidate.summary && (
              <p className="break-words whitespace-pre-wrap">{candidate.summary}</p>
            )}
            {candidate.reference_url && (
              <a
                className="text-primary block underline"
                href={candidate.reference_url}
                target="_blank"
                rel="noreferrer"
              >
                {t("openCandidate")}
              </a>
            )}
            {candidate.external_task_id && (
              <p className="break-all">
                {t("externalTask")} ·{" "}
                {taskUrl ? (
                  <a
                    className="text-primary underline"
                    href={taskUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("openTask")}
                  </a>
                ) : (
                  candidate.external_task_id
                )}
              </p>
            )}
            {Object.entries(candidate.input_versions).map(([ref, id]) => {
              const key = ref.split("/", 1)[0] ?? "";
              const src = flow.nodes.find((n) => n.key === key);
              const v = src?.deliverables.find((item) => item.id === id);
              return (
                v && (
                  <button
                    key={ref}
                    className="text-primary block text-xs underline"
                    onClick={() => {
                      locate(key, groupOf(v), id);
                      setPanel("outputs");
                    }}
                  >
                    {t(`stages.${key}`)} ·{" "}
                    {v.legacy_whole_node
                      ? t("legacyItem")
                      : src?.required_outputs.includes(v.kind)
                        ? t(`items.${v.kind}`)
                        : v.kind}{" "}
                    · {v.version}
                  </button>
                )
              );
            })}
            {candidate.source_message_id && node.conversation_id && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setTarget({ id: candidate.source_message_id!, visit: Date.now() });
                  setPanel("work");
                }}
              >
                {t("sourceMessage")}
              </Button>
            )}
            <p className="text-muted-foreground text-xs">
              {new Date(candidate.created_at).toLocaleString()}
            </p>
            {candidate.decisions.map((d) => (
              <div key={d.id} className="bg-muted rounded-md p-2 text-xs">
                {t(`dimension.${d.dimension}`)} · {t(`status.${d.verdict}`)}
                <p className="text-muted-foreground">
                  {d.reviewer_name ?? d.reviewer_user_id} ·{" "}
                  {new Date(d.created_at).toLocaleString()}
                </p>
                {d.note && <p className="mt-1 whitespace-pre-wrap">{d.note}</p>}
              </div>
            ))}
            {project.can_edit && (
              <DeliveryReview
                key={candidate.id}
                version={candidate}
                node={node}
                actions={actions}
              />
            )}
          </div>
        )}
        {project.can_use &&
          (registering ? (
            <RegisterDelivery
              onSelectKind={(next) => locate(node.key, next)}
              onSaved={(id) => {
                const visibleKey =
                  new URLSearchParams(window.location.search).get("node") ?? flow.nodes[0]?.key;
                if (visibleKey === node.key) {
                  locate(node.key, kind, id);
                  setRegistering(false);
                }
              }}
              {...{ node, nodes: flow.nodes, kind, sourceId, actions }}
              onClose={() => setRegistering(false)}
            />
          ) : (
            <Button size="sm" variant="outline" onClick={() => openForm(null)}>
              {t("registerCandidate")}
            </Button>
          ))}
        <Button asChild size="sm" variant="ghost">
          <Link href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=files`}>{t("openFiles")}</Link>
        </Button>
      </aside>
    </>
  );
}
