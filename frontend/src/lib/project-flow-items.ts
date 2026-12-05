import type { DeliverableVersion, FlowNode, ReviewDecision } from "./project-flow-api";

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

export function statusFor(node: FlowNode, nodes: FlowNode[]) {
  if (complete(node)) return "accepted";
  if (node.required_inputs.some((key) => !nodes.some((n) => n.key === key && complete(n))))
    return "blocked";
  const groups = new Map(node.deliverables.map((v) => [v.kind, v]));
  if (Array.from(groups.values()).some((v) => v.decisions.some((d) => d.verdict === "returned")))
    return "returned";
  return "attention";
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
