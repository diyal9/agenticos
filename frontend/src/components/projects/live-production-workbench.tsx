"use client";

import Link from "next/link";
import { ROUTES } from "@/lib/constants";
import { useEffect, useRef, useState } from "react";
import { useUrlState } from "@/hooks/use-url-state";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2,
  Circle,
  LockKeyhole,
  RotateCcw,
  MessageSquare,
  PackageCheck,
  Play,
  ArrowRight,
} from "lucide-react";
import { Badge, Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui";
import { FlowNodeChat } from "./flow-node-chat";
import { DevicePlaytest } from "./device-playtest";
import { MilestoneExecution } from "./milestone-execution";
import { CandidateReference, DeliveryReview, RegisterDelivery } from "./flow-delivery";
import {
  useMilestoneWorkflow,
  useProjectExecutions,
  type useProjectFlow,
} from "@/hooks/use-project-flow";
import { MilestoneNativeResults, MilestoneNativeWorkflow } from "./milestone-native-workflow";
import type {
  DeliverableVersion,
  ExecutionView,
  FlowNode,
  ProjectFlow,
} from "@/lib/project-flow-api";
import {
  complete,
  displayBuildVersion,
  buildPlaytest,
  isH5Item,
  handoffFields,
  inputFields,
  nextMilestone,
  milestoneStatusKey,
  missingOutputs,
  outputsForBuild,
  signedWorkbenchBuild,
  playableForRun,
  signed,
  signedPlayable,
  statusFor,
} from "@/lib/project-flow-items";
import { useAuthStore } from "@/stores";
import type { Project } from "@/types/projects";
import styles from "./production-workspace.module.css";

type Actions = ReturnType<typeof useProjectFlow>;
type Panel = "work" | "flow" | "outputs";
const marks = {
  accepted: CheckCircle2,
  returned: RotateCcw,
  blocked: LockKeyhole,
  attention: Circle,
};
const statusVariants = {
  accepted: "success",
  returned: "destructive",
  blocked: "warning",
  attention: "secondary",
} as const;

function locate(node: string, kind?: string, version?: string, playable?: string, build?: string) {
  const url = new URL(window.location.href);
  if (url.searchParams.get("node") !== node) {
    url.searchParams.delete("view");
    url.searchParams.delete("run");
    url.searchParams.delete("playable");
    url.searchParams.delete("build");
  }
  url.searchParams.set("node", node);
  if (kind) url.searchParams.set("item", kind);
  else url.searchParams.delete("item");
  if (version) url.searchParams.set("version", version);
  else url.searchParams.delete("version");
  if (playable) url.searchParams.set("playable", playable);
  if (build) url.searchParams.set("build", build);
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
  const [panel, setPanel] = useState<Panel>(() => {
    const versionId = params.get("version");
    const device = flow.nodes.find((entry) => entry.key === "device");
    return versionId &&
      !device?.deliverables.some((item) => item.id === versionId && isH5Item(item))
      ? "outputs"
      : "work";
  });
  const [drafts] = useState(() => new Map<string, string>());
  const userId = useAuthStore((state) => state.user?.id);
  const requestedNode = params.get("node");
  const node = flow.nodes.find((n) => n.key === requestedNode) ?? nextMilestone(flow.nodes);
  const { query: workbench } = useProjectExecutions(
    flow.project_id,
    "production",
    flow.nodes.some((entry) => entry.key === "production"),
  );
  const nativeWorkflow = useMilestoneWorkflow(flow.project_id, "production");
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
  const done = flow.nodes.filter((entry) => statusFor(entry, flow.nodes) === "accepted").length;
  return (
    <div className={styles.workspace}>
      <div className={styles.switcher} role="group" aria-label={t("activityHeading")}>
        {(["flow", "work", "outputs"] as const).map((p) => (
          <Button key={p} variant="ghost" aria-pressed={p === panel} onClick={() => setPanel(p)}>
            {t(p === "flow" ? "flow" : p === "work" ? "currentMilestone" : "deliverables")}
          </Button>
        ))}
      </div>
      <div className={styles.columns}>
        <nav
          aria-label={t("flow")}
          className={styles.milestones}
          data-mobile-active={panel === "flow"}
        >
          <div className={styles.railHeader}>
            <h3>{t("flow")}</h3>
            <p>{t("progress", { done, total: flow.nodes.length })}</p>
            <progress max={flow.nodes.length} value={done} aria-label={t("flow")} />
          </div>
          <ol className={styles.rail}>
            {flow.nodes.map((n) => {
              const status = statusFor(n, flow.nodes);
              const Icon = marks[status];
              return (
                <li key={n.id}>
                  <button
                    type="button"
                    aria-current={n.id === node.id ? "step" : undefined}
                    data-status={status}
                    onClick={() => {
                      locate(n.key);
                      setPanel("work");
                    }}
                    className={styles.step}
                  >
                    <span className={styles.stepIcon}>
                      <Icon aria-hidden />
                    </span>
                    <span>
                      <strong>{t(`stages.${n.key}`)}</strong>
                      <small className={status === "accepted" ? "sr-only" : undefined}>
                        {t(milestoneStatusKey(n, flow.nodes, status))}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <NodeWorkspace
          key={node.id}
          {...{ node, flow, project, actions, panel, setPanel, drafts }}
          viewerId={userId}
          selectedKind={params.get("item")}
          selectedVersion={params.get("version")}
          playableId={params.get("playable")}
          buildId={params.get("build")}
          workbenchRuns={node.key === "production" ? (workbench.data?.runs ?? []) : []}
          nativeWorkflow={nativeWorkflow}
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
  viewerId,
  selectedKind,
  selectedVersion,
  playableId,
  buildId,
  workbenchRuns,
  nativeWorkflow,
}: {
  node: FlowNode;
  flow: ProjectFlow;
  project: Project;
  actions: Actions;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  drafts: Map<string, string>;
  viewerId: string | undefined;
  selectedKind: string | null;
  selectedVersion: string | null;
  playableId: string | null;
  buildId: string | null;
  workbenchRuns: ExecutionView[];
  nativeWorkflow: ReturnType<typeof useMilestoneWorkflow>;
}) {
  const t = useTranslations("projects.production");
  const format = useFormatter();
  const assignedToMe = !!viewerId && (node.owner_user_id ?? project.owner_user_id) === viewerId;
  const [draft] = useState(() => ({
    read: () => drafts.get(node.id) ?? "",
    write: (text: string) => {
      drafts.set(node.id, text);
    },
  }));
  const [recordingPreview, setRecordingPreview] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; visit: number } | null>(null);
  const executable = node.key === "prototype" || node.key === "production";
  const [requestedView, setWorkTab] = useUrlState("view");
  const workTab =
    executable &&
    (requestedView === "execution" || (requestedView !== "discussion" && node.key === "production"))
      ? "execution"
      : "discussion";
  const [selectedRunId, setSelectedRunId] = useState("");
  const [requestedRunId, setNativeRunId] = useUrlState("run");
  const nativeIds = node.key === "production" ? nativeWorkflow.query.data?.run_ids : undefined;
  const nativeRunId =
    requestedRunId && nativeIds?.includes(requestedRunId)
      ? requestedRunId
      : (nativeIds?.[0] ?? null);
  const [repeatExecution, setRepeatExecution] = useState(false);
  const [showNativeResults, setShowNativeResults] = useState(false);
  const selectedRun = workbenchRuns.find((run) => run.id === (buildId ?? selectedRunId));
  const sidebar = useRef<HTMLElement>(null);
  const [outputFocus, setOutputFocus] = useState(0);
  useEffect(() => {
    if (!outputFocus) return;
    sidebar.current?.focus({ preventScroll: true });
    sidebar.current?.scrollIntoView({ block: "nearest" });
  }, [outputFocus]);
  const groupOf = (v: DeliverableVersion) => (v.legacy_whole_node ? "_legacy" : v.kind);
  const pendingBuild = node.pending_build;
  const focusedBuild = node.key === "production" && buildId;
  const reviewingBuild =
    pendingBuild && (buildId ?? selectedRun?.id) === pendingBuild.execution_id
      ? pendingBuild
      : null;
  const signoffBuild =
    pendingBuild && assignedToMe && project.can_edit
      ? () => {
          actions.signoffBuild.mutate(
            {
              executionId: pendingBuild.execution_id,
              data: {
                build_sha256: pendingBuild.build_sha256,
                expected_node_revision: node.revision,
              },
            },
            {
              onSuccess: () => {
                locate("production", undefined, undefined, undefined, pendingBuild.execution_id);
                setPanel("work");
              },
            },
          );
        }
      : undefined;
  const production = flow.nodes.find((entry) => entry.key === "production");
  const device = flow.nodes.find((entry) => entry.key === "device");
  const selectedInputBuild = node.deliverables.find((item) => item.id === selectedVersion)
    ?.input_versions["production/build"];
  const deviceBuild =
    node.key === "device"
      ? !buildId && selectedInputBuild
        ? production?.deliverables.find((item) => item.id === selectedInputBuild && signed(item))
        : signedWorkbenchBuild(production, buildId)
      : undefined;
  const playtest = deviceBuild && buildPlaytest(node, deviceBuild, selectedVersion);
  const nodeVersions = focusedBuild
    ? node.deliverables.filter(
        (item) => item.source === "workbench" && item.external_task_id === buildId,
      )
    : selectedRun
      ? node.deliverables.filter(
          (item) =>
            item.source === "workbench" && item.external_task_id === selectedRun.external_id,
        )
      : node.key === "review" && playableId
        ? node.deliverables.filter(
            (item) => item.input_versions["prototype/playable"] === playableId,
          )
        : node.key === "production" && playableId
          ? node.deliverables.filter(
              (item) => playableForRun(flow.nodes, item.input_versions)?.id === playableId,
            )
          : node.key === "device" && buildId && !deviceBuild
            ? []
            : outputsForBuild(node, deviceBuild);
  const candidates = nodeVersions.filter((item) => !isH5Item(item));
  const kinds = Array.from(new Set([...node.required_outputs, ...candidates.map(groupOf)]));
  const label = (kind: string) =>
    kind === "_legacy"
      ? t("legacyItem")
      : kind === "h5_preview"
        ? t("h5.previewVersion")
        : node.required_outputs.includes(kind)
          ? t(`items.${kind}`)
          : kind;
  const signedBuild =
    node.key === "production" && !reviewingBuild && (focusedBuild || !pendingBuild)
      ? candidates.findLast(
          (item) => item.kind === "build" && item.source === "workbench" && signed(item),
        )
      : undefined;
  const picked = candidates.find((v) => v.id === selectedVersion);
  const lastVersion = candidates.at(-1);
  const kind = picked
    ? groupOf(picked)
    : selectedKind &&
        (kinds.includes(selectedKind) || (deviceBuild && selectedKind === "h5_preview"))
      ? selectedKind
      : playtest || (signedBuild && !focusedBuild)
        ? ""
        : focusedBuild
          ? "build"
          : lastVersion
            ? ((playableId && node.key === "review"
                ? kinds.find(
                    (key) => !candidates.some((item) => groupOf(item) === key && signed(item)),
                  )
                : undefined) ?? groupOf(lastVersion))
            : (kinds[0] ?? "");
  const versions = candidates.filter((v) => groupOf(v) === kind).toReversed();
  const candidate = selectedVersion ? picked : versions[0];
  const pinned = signedPlayable(flow.nodes, playableId);
  const reviewed = signedPlayable(
    flow.nodes,
    candidate?.input_versions["prototype/playable"] ?? null,
  );
  const packageToHandoff = pinned ?? reviewed;
  const canHandoff =
    node.key === "review" &&
    project.can_edit &&
    production &&
    packageToHandoff &&
    handoffFields(inputFields(production, flow.nodes, new Set()), packageToHandoff.id).every(
      (field) => field.versions.length > 0,
    );
  const nextReview =
    pinned && node.key === "review"
      ? kinds.find((key) => !candidates.some((item) => groupOf(item) === key && signed(item)))
      : undefined;
  const taskReference = candidate?.external_task_id?.trim() ?? "";
  const taskUrl =
    /^https?:\/\//i.test(taskReference) && URL.canParse(taskReference) ? taskReference : null;
  const missing = node.required_inputs.filter(
    (key) => !flow.nodes.some((n) => n.key === key && complete(n)),
  );
  const openVersion = (v: DeliverableVersion) => {
    locate(node.key, groupOf(v), v.id, undefined, deviceBuild?.external_task_id ?? undefined);
    setPanel("outputs");
    setRegistering(false);
    setOutputFocus((current) => current + 1);
  };
  const openForm = (id: string | null, outputKind?: string) => {
    const formKind =
      outputKind ?? (node.required_outputs.includes(kind) ? kind : node.required_outputs[0]);
    locate(node.key, formKind, undefined, undefined, deviceBuild?.external_task_id ?? undefined);
    setSourceId(id);
    setRegistering(true);
    setPanel("outputs");
    setOutputFocus((current) => current + 1);
  };
  const activity = node.deliverables
    .flatMap((v) => v.decisions.map((d) => ({ v, d })))
    .sort((a, b) => b.d.created_at.localeCompare(a.d.created_at));

  const nodeStatus = statusFor(node, flow.nodes, deviceBuild?.external_task_id);
  const missingDeviceOutputs = deviceBuild ? missingOutputs(node, candidates) : [];
  const deviceOwnerId = device?.owner_user_id ?? project.owner_user_id;
  const deviceOwner =
    viewerId && viewerId === deviceOwnerId
      ? t("deviceOwnerYou")
      : (device?.owner_name ?? t(deviceOwnerId ? "deviceOwnerMilestone" : "deviceOwnerUnassigned"));
  const missingInput = missing[0];
  const releasable = [...new Map(candidates.map((item) => [groupOf(item), item])).values()].find(
    (item) =>
      (item.legacy_whole_node || node.required_outputs.includes(item.kind)) &&
      !candidates.some((version) => groupOf(version) === groupOf(item) && signed(version)),
  );
  const next = nextMilestone(flow.nodes);
  const nextNode = next && statusFor(next, flow.nodes) !== "accepted" ? next : null;
  const canRegister =
    project.can_use &&
    !missing.length &&
    !(node.key === "production" && (playableId || buildId)) &&
    !(node.key === "device" && buildId && !deviceBuild);
  const registerIsPrimary =
    nodeStatus !== "accepted" && !executable && !deviceBuild && !releasable && canRegister;
  const registerDeviceInWork =
    !!deviceBuild && assignedToMe && missingDeviceOutputs.length > 0 && canRegister;
  const deviceWorkReady = !playtest || playtest.status === "passed";
  const showDeviceAction =
    deviceBuild &&
    deviceWorkReady &&
    recordingPreview !== playtest?.preview.id &&
    assignedToMe &&
    !registering &&
    nodeStatus !== "accepted";
  const buildSigner = deviceBuild?.decisions.find(
    (decision) => decision.dimension === "overall" && decision.verdict === "accepted",
  )?.reviewer_name;
  const handedOff = !!signedBuild && !!device;
  const deviceHandoffReady = Boolean(
    signedBuild?.external_task_id &&
    device &&
    !complete({ ...device, deliverables: outputsForBuild(device, signedBuild) }),
  );
  const allowStart = !handedOff || repeatExecution;
  const prioritizeNative = Boolean(nativeRunId && !focusedBuild && !playableId && !buildId);
  const nativePanel = node.key === "production" && (
    <MilestoneNativeWorkflow
      binding={nativeWorkflow}
      buildSigned={handedOff}
      canStart={allowStart && project.can_use}
      runId={nativeRunId}
      selectRun={(id) => {
        setNativeRunId(id);
        setShowNativeResults(Boolean(id));
      }}
    />
  );
  const nextAction =
    deviceHandoffReady && signedBuild && device
      ? {
          label: t("openDeviceTesting"),
          detail:
            deviceOwnerId === viewerId && viewerId
              ? t("deviceHandoffYours")
              : t("deviceHandoffTo", { owner: deviceOwner }),
          open: () => {
            locate(
              device.key,
              undefined,
              undefined,
              undefined,
              signedBuild.external_task_id ?? undefined,
            );
            setPanel("work");
          },
        }
      : selectedVersion || playableId || buildId || deviceBuild || pendingBuild
        ? null
        : missingInput
          ? {
              label: t("viewRequiredInputs"),
              detail: t("blockedBy", {
                names: missing.map((key) => t(`stages.${key}`)).join("、"),
              }),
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
                  label: t(nodeStatus === "returned" ? "viewReturn" : "inspectCandidate"),
                  detail: `${label(groupOf(releasable))} · ${releasable.version}`,
                  open: () => openVersion(releasable),
                }
              : nodeStatus !== "accepted" && executable && workTab !== "execution"
                ? {
                    label: t("openMilestoneExecution"),
                    detail: t(`execution.${node.key}`),
                    open: () => setWorkTab("execution"),
                  }
                : registerIsPrimary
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
        className={styles.stage}
        data-mobile-active={panel === "work"}
      >
        <header className={styles.stageHeader}>
          <div className={styles.stageTitle}>
            <h3>{t(`stages.${node.key}`)}</h3>
            {!deviceBuild && (
              <Badge variant={reviewingBuild ? "secondary" : statusVariants[nodeStatus]}>
                {reviewingBuild
                  ? t("execution.awaitingSignoff")
                  : t(
                      nodeStatus === "attention" && !node.deliverables.length
                        ? "missingItem"
                        : `status.${nodeStatus}`,
                    )}
              </Badge>
            )}
          </div>
          {deviceBuild ? (
            <div className="mt-2 space-y-2">
              <p className="text-sm">
                <strong className="text-foreground">
                  {t("deviceBuildVersion", { version: displayBuildVersion(deviceBuild.version) })}
                </strong>
                {buildSigner && <> · {t("h5.signedBy", { name: buildSigner })}</>}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="font-semibold">
                  {t(nodeStatus === "accepted" ? "h5.deviceDone" : "h5.devicePending")}
                </span>
                <span className="text-muted-foreground">
                  {t("deviceAssignee", { owner: deviceOwner })}
                </span>
              </div>
              <details className="text-muted-foreground text-xs">
                <summary className="w-fit max-w-full cursor-pointer rounded-sm py-1 break-words focus-visible:outline-2">
                  {t("deviceBuildSource")}
                </summary>
                <div className="mt-1 space-y-1 border-s ps-3">
                  <span className="block break-all">{deviceBuild.version}</span>
                  <CandidateReference projectId={project.id} version={deviceBuild} />
                </div>
              </details>
              {missingDeviceOutputs.length > 0 && (
                <p>
                  {t("missingOutputList", {
                    items: format.list(missingDeviceOutputs.map(label), { type: "unit" }),
                  })}
                </p>
              )}
              {showDeviceAction && registerDeviceInWork && (
                <Button
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={() => openForm(null, missingDeviceOutputs[0])}
                >
                  {t("registerDeviceOutput")}
                </Button>
              )}
              {showDeviceAction && !registerDeviceInWork && releasable && (
                <Button
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  onClick={() => openVersion(releasable)}
                >
                  {t("reviewDeviceOutputs")}
                  <ArrowRight aria-hidden />
                </Button>
              )}
            </div>
          ) : (
            <>
              <p>{t(`guidance.${node.key}`)}</p>
              {assignedToMe && nodeStatus !== "accepted" && (
                <p className={styles.assigned}>{t("assignedToYou")}</p>
              )}
            </>
          )}
        </header>
        {deviceBuild && playtest && (
          <DevicePlaytest
            key={playtest.preview.id}
            playtest={playtest}
            node={node}
            canRecord={assignedToMe && project.can_use}
            recording={recordingPreview === playtest.preview.id}
            onRecordingChange={(open) => setRecordingPreview(open ? playtest.preview.id : null)}
            save={actions.addDeliverable}
            onSelect={(id) =>
              locate(node.key, undefined, id, undefined, deviceBuild.external_task_id ?? undefined)
            }
          />
        )}
        {node.key === "device" && buildId && !deviceBuild && (
          <p role="status" className="text-muted-foreground text-sm">
            {t("execution.buildUnavailable")}
          </p>
        )}
        {nextAction &&
          (deviceHandoffReady ||
            !(workTab === "execution" && requestedRunId && nativeIds?.includes(requestedRunId))) &&
          !(executable && requestedView === "discussion") && (
            <div className={styles.next}>
              <div>
                <h4>
                  {t(
                    deviceHandoffReady
                      ? nodeStatus === "accepted"
                        ? "developmentSigned"
                        : "buildSignedTitle"
                      : "nextAction",
                  )}
                </h4>
                <p>{nextAction.detail}</p>
              </div>
              <Button
                size="sm"
                className="h-auto min-h-8 whitespace-normal"
                onClick={nextAction.open}
              >
                {nextAction.label}
                <ArrowRight aria-hidden />
              </Button>
            </div>
          )}
        <Tabs value={workTab} onValueChange={setWorkTab}>
          {executable && (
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
          {executable && (
            <TabsContent
              value="execution"
              forceMount
              className="space-y-3 data-[state=inactive]:hidden"
            >
              {prioritizeNative && nativePanel}
              {handedOff && !focusedBuild && project.can_use && (
                <button
                  type="button"
                  aria-expanded={repeatExecution}
                  onClick={() => setRepeatExecution(!repeatExecution)}
                  className="text-muted-foreground text-sm underline underline-offset-4"
                >
                  {t("repeatExecution")}
                </button>
              )}
              <MilestoneExecution
                key={node.key === "production" ? (playableId ?? node.id) : node.id}
                node={node}
                flow={flow}
                canStart={
                  allowStart && (node.key === "production" ? project.can_edit : project.can_use)
                }
                blocked={missing.length > 0}
                playableId={node.key === "production" ? playableId : null}
                buildId={node.key === "production" ? buildId : null}
                secondaryStart={Boolean(nextAction)}
                signoffHandoff={t("deviceAssignee", { owner: deviceOwner })}
                milestoneOwner={nodeStatus === "accepted" ? null : assignedToMe ? "self" : "owner"}
                signoffPending={actions.signoffBuild?.isPending}
                onSignoff={signoffBuild}
                readDiscussionDraft={draft.read}
                onViewRun={
                  node.key === "production" && !focusedBuild
                    ? (runId) => {
                        setShowNativeResults(false);
                        setSelectedRunId(runId);
                        setPanel("outputs");
                        setOutputFocus((current) => current + 1);
                      }
                    : undefined
                }
                onViewOutput={
                  node.key === "production"
                    ? undefined
                    : (taskId) => {
                        const versions = node.deliverables.filter(
                          (item) => item.external_task_id === taskId,
                        );
                        const output =
                          versions.findLast((item) => item.kind === "build") ?? versions.at(-1);
                        if (output) openVersion(output);
                      }
                }
              />
              {!prioritizeNative && nativePanel}
              {nativeRunId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowNativeResults(true);
                    setPanel("outputs");
                  }}
                >
                  {t("execution.viewRunDeliverables")}
                </Button>
              )}
            </TabsContent>
          )}
          <TabsContent
            value="discussion"
            forceMount
            className="space-y-3 data-[state=inactive]:hidden"
          >
            {executable && (
              <p className="text-muted-foreground text-xs">
                <Link
                  className="hover:text-foreground underline underline-offset-2"
                  href={`${ROUTES.PROJECT_DETAIL(project.id)}?tab=chats`}
                >
                  {t("projectDiscussionHistory")}
                </Link>
              </p>
            )}
            {!executable && node.conversation_id && (
              <h4 className="text-sm font-semibold">{t("continueDiscussion")}</h4>
            )}
            {node.conversation_id ? (
              <FlowNodeChat
                node={node}
                agentId={project.default_agent_id}
                draft={draft}
                canUse={project.can_use}
                onRegister={canRegister ? openForm : undefined}
                onPreview={openVersion}
                target={target}
              />
            ) : (
              project.can_use && (
                <div className="border-t pt-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="-ms-2 px-2"
                    disabled={actions.openDiscussion.isPending}
                    onClick={() =>
                      actions.openDiscussion.mutate({
                        nodeKey: node.key,
                        title: t(`stages.${node.key}`),
                      })
                    }
                  >
                    <MessageSquare aria-hidden />
                    {t("startNodeChat")}
                  </Button>
                </div>
              )
            )}
            {activity.length > 0 && (
              <details className="border-t py-2">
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
        tabIndex={-1}
        aria-label={t("deliverables")}
        className={styles.outputs}
        data-mobile-active={panel === "outputs"}
      >
        <h3 className={styles.outputsTitle}>
          <PackageCheck className="text-muted-foreground size-4" aria-hidden />
          {t("deliverables")}
        </h3>
        {nativeRunId && showNativeResults ? (
          <MilestoneNativeResults runId={nativeRunId} back={() => setShowNativeResults(false)} />
        ) : (
          <>
            {node.key === "production" && workbenchRuns.length > 0 && (
              <div className="mb-3 space-y-2 text-sm">
                {!focusedBuild && (
                  <label className="block">
                    {t("execution.runOutputFilter")}
                    <select
                      className="bg-background mt-1 w-full rounded-md border p-2"
                      value={selectedRun?.id ?? ""}
                      onChange={(event) => setSelectedRunId(event.target.value)}
                    >
                      <option value="">{t("execution.allDeliverables")}</option>
                      {workbenchRuns.map((run) => (
                        <option key={run.id} value={run.id}>
                          {run.objective}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {selectedRun?.build_receipt && (
                  <div className="space-y-1">
                    <p className="font-medium">{t("execution.buildReceipt")}</p>
                    <p className="text-xs break-all">
                      {t("execution.buildDigest", { hash: selectedRun.build_receipt.build_sha256 })}
                    </p>
                  </div>
                )}
                {selectedRun?.attention?.map(({ step_id, kind: attentionKind }) => (
                  <p key={`${step_id}:${attentionKind}`} role="status">
                    {t(`execution.next.${attentionKind}`, {
                      step: selectedRun.steps.find((step) => step.id === step_id)?.title ?? step_id,
                    })}
                  </p>
                ))}
                {selectedRun?.url && (
                  <a className="underline" href={selectedRun.url} target="_blank" rel="noreferrer">
                    {t("execution.openWorkbench")}
                  </a>
                )}
              </div>
            )}
            {pinned && node.key === "review" && (
              <p className="text-muted-foreground mb-2 text-xs">
                {t("reviewingPlayable", { version: pinned.version })}
              </p>
            )}
            {reviewingBuild && (
              <div className="mb-2 space-y-2">
                <p className="text-muted-foreground text-xs">
                  {t("buildPendingVersion", { version: reviewingBuild.version })}
                </p>
                {signoffBuild &&
                  selectedRun?.build_receipt?.build_sha256 === reviewingBuild.build_sha256 && (
                    <Button
                      size="sm"
                      disabled={actions.signoffBuild.isPending}
                      className={styles.mobileRegister}
                      onClick={signoffBuild}
                    >
                      {t(
                        actions.signoffBuild.isPending
                          ? "execution.signingBuild"
                          : "execution.signBuild",
                      )}
                    </Button>
                  )}
              </div>
            )}
            <div className={styles.outputList}>
              {kinds.map((k) => {
                const list = candidates.filter((v) => groupOf(v) === k);
                const latest = list.at(-1);
                const status = latest
                  ? signed(latest)
                    ? "accepted"
                    : latest.decisions.some((d) => d.verdict === "returned")
                      ? "returned"
                      : "attention"
                  : reviewingBuild
                    ? "attention"
                    : "missing";
                return (
                  <button
                    key={k}
                    aria-pressed={k === kind}
                    onClick={() => {
                      locate(node.key, k);
                      setRegistering(false);
                    }}
                    className={styles.outputRow}
                  >
                    <strong>{label(k)}</strong>
                    <small data-status={status}>
                      {status === "missing" ? t("missingItem") : t(`status.${status}`)}
                    </small>
                  </button>
                );
              })}
            </div>
            {selectedVersion &&
              !picked &&
              !nodeVersions.some((item) => item.id === selectedVersion && isH5Item(item)) && (
                <p className="text-muted-foreground text-sm" role="status">
                  {t("versionUnavailable")}
                </p>
              )}
            {candidate && (
              <div className={styles.candidate}>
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
                <CandidateReference key={candidate.id} projectId={project.id} version={candidate} />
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
                      setWorkTab("discussion");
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
                {project.can_edit &&
                  node.key === "prototype" &&
                  candidate.kind === "playable" &&
                  signed(candidate) && (
                    <Button
                      size="sm"
                      onClick={() => {
                        locate("review", undefined, undefined, candidate.id);
                        setPanel("outputs");
                      }}
                    >
                      {t("reviewThisPlayable")}
                    </Button>
                  )}
                {nextReview && nextReview !== kind && signed(candidate) && !canHandoff && (
                  <Button size="sm" onClick={() => locate(node.key, nextReview)}>
                    {t("reviewNextItem", { item: label(nextReview) })}
                  </Button>
                )}
              </div>
            )}
            {canHandoff && (
              <Button
                size="sm"
                className="mb-2"
                onClick={() => {
                  locate(production.key, undefined, undefined, packageToHandoff.id);
                  setPanel("work");
                }}
              >
                {t("handoffThisPlayable", { version: packageToHandoff.version })}
              </Button>
            )}
            {pinned && node.key === "review" && missing.length > 0 && (
              <p className="text-muted-foreground mb-2 text-xs">
                {t("blockedBy", { names: missing.map((key) => t(`stages.${key}`)).join("、") })}
              </p>
            )}
            {canRegister &&
              ((!playtest && !signedBuild) ||
                registering ||
                !!kind ||
                (registerDeviceInWork && deviceWorkReady)) &&
              (registering ? (
                <RegisterDelivery
                  onSelectKind={(next) =>
                    locate(
                      node.key,
                      next,
                      undefined,
                      undefined,
                      deviceBuild?.external_task_id ?? undefined,
                    )
                  }
                  onSaved={(id) => {
                    const visibleKey =
                      new URLSearchParams(window.location.search).get("node") ?? flow.nodes[0]?.key;
                    if (visibleKey === node.key) {
                      locate(
                        node.key,
                        kind,
                        id,
                        undefined,
                        deviceBuild?.external_task_id ?? undefined,
                      );
                      if (kind === "h5_preview") setPanel("work");
                      setRegistering(false);
                    }
                  }}
                  {...{ node, nodes: flow.nodes, kind, sourceId, actions }}
                  playableId={node.key === "review" ? pinned?.id : undefined}
                  buildTaskId={deviceBuild?.external_task_id ?? undefined}
                  onClose={() => setRegistering(false)}
                />
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  className={
                    (registerIsPrimary && !playableId) || (registerDeviceInWork && deviceWorkReady)
                      ? styles.mobileRegister
                      : undefined
                  }
                  onClick={() => openForm(null)}
                >
                  {t("registerCandidate")}
                </Button>
              ))}
          </>
        )}
      </aside>
    </>
  );
}
