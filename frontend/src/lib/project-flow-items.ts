import type { DeliverableVersion, FlowNode, ReviewDecision } from "./project-flow-api";
import { ROUTES } from "./constants";

export function milestoneHref(projectId: string, node: string, version?: string) {
  const params = new URLSearchParams({ tab: "production", node });
  if (version) params.set("version", version);
  return `${ROUTES.PROJECT_DETAIL(projectId)}?${params}`;
}

export function milestoneDiscussionHref(projectId: string, node: string) {
  return milestoneHref(projectId, node) + "&view=discussion";
}

/** Keep human-authored labels intact; the generated Web label ends with the run suffix. */
export function displayBuildVersion(version: string): string {
  return version.replace(/^Web-[a-f0-9]{12}-([a-f0-9]{8})$/i, "Web-$1");
}

export function isDeviceHandoff(node: FlowNode, itemId: string) {
  return node.key === "device" && !node.deliverables.some((item) => item.id === itemId);
}

export function signoffHref(projectId: string, node: FlowNode, itemId: string) {
  return isDeviceHandoff(node, itemId) || node.pending_build?.execution_id === itemId
    ? `${milestoneHref(projectId, node.key)}&build=${encodeURIComponent(itemId)}`
    : milestoneHref(projectId, node.key, itemId);
}

export function signoffFor(item: DeliverableVersion): ReviewDecision["dimension"] {
  if (!item.legacy_whole_node) {
    if (item.kind === "gameplay_review") return "gameplay";
    if (item.kind === "art_review") return "art";
  }
  return "overall";
}

export function signed(item: DeliverableVersion) {
  return item.decisions.some((d) => d.dimension === signoffFor(item) && d.verdict === "accepted");
}

export function complete(node: FlowNode) {
  const approved = node.deliverables.filter(signed);
  return (
    approved.some((v) => v.legacy_whole_node) ||
    node.required_outputs.every((kind) => approved.some((v) => v.kind === kind))
  );
}

export function signedWorkbenchBuild(production?: FlowNode, runId?: string | null) {
  return production?.deliverables.findLast(
    (item) =>
      item.kind === "build" &&
      item.source === "workbench" &&
      !!item.external_task_id &&
      (!runId || item.external_task_id === runId) &&
      signed(item),
  );
}

export function outputsForBuild(node: FlowNode, build?: DeliverableVersion) {
  return build
    ? node.deliverables.filter((item) => item.input_versions["production/build"] === build.id)
    : node.deliverables;
}

export function isH5Item(item: DeliverableVersion) {
  return ["h5_preview", "h5_passed", "h5_issue"].includes(item.kind);
}

export function buildPlaytest(
  node: FlowNode,
  build: DeliverableVersion,
  versionId?: string | null,
) {
  const items = outputsForBuild(node, build);
  const previews = items.filter(
    (item) =>
      item.kind === "h5_preview" &&
      item.external_task_id === build.external_task_id &&
      item.reference_url &&
      /^https?:\/\//i.test(item.reference_url),
  );
  const selected = items.find((item) => item.id === versionId);
  const id =
    selected && isH5Item(selected)
      ? selected.kind === "h5_preview"
        ? selected.id
        : selected.external_task_id
      : undefined;
  const preview = id ? previews.find((item) => item.id === id) : previews.at(-1);
  if (!preview?.reference_url) return null;
  const result = items.findLast(
    (item) =>
      (item.kind === "h5_passed" || item.kind === "h5_issue") &&
      item.external_task_id === preview.id,
  );
  const decision = preview.decisions.find((item) => item.dimension === "gameplay");
  const status = result
    ? result.kind === "h5_passed"
      ? "passed"
      : "issue"
    : decision
      ? decision.verdict === "accepted"
        ? "passed"
        : "issue"
      : "pending";
  return {
    preview,
    previews,
    url: preview.reference_url,
    status,
    note: result?.summary ?? decision?.note,
  };
}

export function missingOutputs(node: FlowNode, items: DeliverableVersion[]) {
  return node.required_outputs.filter((kind) => {
    const latest = items.findLast((item) => item.kind === kind || item.legacy_whole_node);
    return !latest || latest.decisions.some((decision) => decision.verdict === "returned");
  });
}

export function statusFor(node: FlowNode, nodes: FlowNode[], buildId?: string | null) {
  if (node.pending_build) return "attention";
  if (node.key === "device") {
    const build = signedWorkbenchBuild(
      nodes.find((entry) => entry.key === "production"),
      buildId,
    );
    node = {
      ...node,
      deliverables: outputsForBuild(node, build).filter((item) => !isH5Item(item)),
    };
  }
  if (complete(node)) return "accepted";
  if (node.required_inputs.some((key) => !nodes.some((n) => n.key === key && complete(n))))
    return "blocked";
  const groups = new Map(node.deliverables.map((v) => [v.kind, v]));
  if (Array.from(groups.values()).some((v) => v.decisions.some((d) => d.verdict === "returned")))
    return "returned";
  return "attention";
}

export function milestoneStatusKey(
  node: FlowNode,
  nodes: FlowNode[],
  status = statusFor(node, nodes),
) {
  if (
    status === "attention" &&
    node.key === "device" &&
    signedWorkbenchBuild(nodes.find((n) => n.key === "production"))
  ) {
    return "h5.devicePending";
  }
  return status === "attention" && !node.deliverables.length
    ? "missingItem"
    : (`status.${status}` as const);
}

export function nextMilestone(nodes: FlowNode[]) {
  return (
    nodes.find((node) => !["accepted", "blocked"].includes(statusFor(node, nodes))) ??
    nodes.find((node) => !complete(node)) ??
    nodes.at(-1)
  );
}

export function pendingSignoffs(
  nodes: FlowNode[],
  userId: string | undefined,
  projectOwner: string | null,
) {
  if (!userId) return [];
  const approvedInputs = new Set(
    nodes.flatMap((node) => node.deliverables.filter(signed).map((item) => item.id)),
  );
  return nodes.flatMap((node) => {
    if (
      (node.owner_user_id ?? projectOwner) !== userId ||
      node.required_inputs.some(
        (key) => !nodes.some((source) => source.key === key && complete(source)),
      )
    )
      return [];
    if (node.pending_build) {
      return [
        {
          node,
          item: {
            id: node.pending_build.execution_id,
            kind: "build",
            version: node.pending_build.version,
            created_at: node.pending_build.created_at,
            legacy_whole_node: false,
          },
        },
      ];
    }
    const build =
      node.key === "device"
        ? signedWorkbenchBuild(nodes.find((source) => source.key === "production"))
        : undefined;
    const outputs = outputsForBuild(node, build);
    if (
      build?.external_task_id &&
      (missingOutputs(node, outputs).length ||
        (buildPlaytest(node, build) && !complete({ ...node, deliverables: outputs })))
    )
      return [{ node, item: { ...build, id: build.external_task_id } }];
    if (
      node.key === "production" &&
      node.deliverables.some(
        (item) => item.kind === "build" && item.source === "workbench" && signed(item),
      )
    )
      return [];
    const latest = new Map(outputs.map((item) => [item.kind, item]));
    return [...latest.values()]
      .filter(
        (item) =>
          (item.legacy_whole_node || node.required_outputs.includes(item.kind)) &&
          !signed(item) &&
          Object.values(item.input_versions).every((id) => approvedInputs.has(id)) &&
          !item.decisions.some((decision) => decision.verdict === "returned"),
      )
      .map((item) => ({ node, item }));
  });
}

/** Pick one whole historical sign-off, or a pinned version of each required item. */
export function inputFields(node: FlowNode, nodes: FlowNode[], legacyInputs: Set<string>) {
  return node.required_inputs.flatMap((key) => {
    const source = nodes.find((n) => n.key === key)!;
    const approved = source.deliverables.filter(signed);
    const legacy = approved.filter((i) => i.legacy_whole_node);
    const hasAll = source.required_outputs.every((kind) =>
      approved.some((v) => !v.legacy_whole_node && v.kind === kind),
    );
    if (legacy.length && (!hasAll || legacyInputs.has(key)))
      return [{ key, stage: key, kind: "", versions: legacy }];
    return source.required_outputs.map((kind) => ({
      key: `${key}/${kind}`,
      stage: key,
      kind,
      versions: approved.filter((v) => !v.legacy_whole_node && v.kind === kind),
    }));
  });
}

export function signedPlayable(nodes: FlowNode[], playableId: string | null) {
  return nodes
    .find((node) => node.key === "prototype")
    ?.deliverables.find(
      (item) => item.id === playableId && item.kind === "playable" && signed(item),
    );
}

type InputField = ReturnType<typeof inputFields>[number];

/** A pinned handoff can only use reviews that actually cite the chosen ZIP. */
export function handoffFields(fields: InputField[], playableId: string): InputField[] {
  return fields.map((field) => ({
    ...field,
    versions: field.versions.filter(
      (item) => item.input_versions["prototype/playable"] === playableId,
    ),
  }));
}

export function playableForRun(nodes: FlowNode[], inputs: Record<string, string>) {
  const review = nodes.find((node) => node.key === "review");
  const ids = new Set(Object.values(inputs));
  const packages = new Set(
    review?.deliverables
      .filter((item) => ids.has(item.id))
      .map((item) => item.input_versions["prototype/playable"]),
  );
  const [id] = packages;
  return packages.size === 1 && id ? signedPlayable(nodes, id) : undefined;
}
