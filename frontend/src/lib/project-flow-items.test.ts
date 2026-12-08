import { expect, it } from "vitest";
import type { DeliverableVersion, FlowNode, ReviewDecision } from "./project-flow-api";
import {
  buildPlaytest,
  handoffFields,
  inputFields,
  milestoneStatusKey,
  missingOutputs,
  nextMilestone,
  pendingSignoffs,
  playableForRun,
  signedWorkbenchBuild,
  signoffHref,
  statusFor,
} from "./project-flow-items";

function item(
  id: string,
  kind: string,
  overrides: Partial<DeliverableVersion> = {},
): DeliverableVersion {
  return {
    id,
    kind,
    version: "v1",
    decisions: [],
    legacy_whole_node: false,
    input_versions: {},
    created_at: "2026-01-01",
    external_task_id: null,
    reference_url: null,
    summary: null,
    source_message_id: null,
    ...overrides,
  };
}
function node(
  key: string,
  required_outputs: string[],
  deliverables: DeliverableVersion[],
  required_inputs: string[] = [],
): FlowNode {
  return {
    key,
    id: key,
    required_outputs,
    deliverables,
    required_inputs,
    conversation_id: null,
    revision: 1,
  };
}
function decision(
  dimension: ReviewDecision["dimension"],
  verdict: ReviewDecision["verdict"],
): ReviewDecision {
  return {
    id: "decision",
    dimension,
    verdict,
    note: "review note",
    reviewer_user_id: "reviewer",
    created_at: "2026-01-01",
  };
}

it("opens exactly the signed playable referenced by the selected reviews", () => {
  const play = item("zip", "playable", { decisions: [decision("overall", "accepted")] });
  const prototype = node("prototype", ["playable"], [play]);
  const reviewItem = (id: string, zip: string) =>
    item(id, "gameplay_review", { input_versions: { "prototype/playable": zip } });
  const review = node(
    "review",
    ["gameplay_review"],
    [reviewItem("old", "other"), reviewItem("new", "zip"), item("empty", "review")],
    ["prototype"],
  );
  const nodes = [prototype, review];
  expect(playableForRun(nodes, { gameplay: "new" })).toEqual(play);
  expect(playableForRun(nodes, { gameplay: "new", art: "old" })).toBeUndefined();
  expect(playableForRun(nodes, { art: "empty" })).toBeUndefined();
  expect(playableForRun([], {})).toBeUndefined();
  expect(handoffFields(inputFields(review, nodes, new Set()), "zip")[0]?.versions).toEqual([]);
  expect(pendingSignoffs(nodes, "owner", "owner").map((x) => x.item.id)).toEqual(["new"]);
  expect(pendingSignoffs(nodes, undefined, "owner")).toEqual([]);
});

it("shows returned evidence until a replacement is submitted and signed", () => {
  const returned = item("old", "report", { decisions: [decision("overall", "returned")] });
  const review = node("review", ["report"], [returned]);
  expect(statusFor(review, [review])).toBe("returned");
  expect(missingOutputs(review, [returned])).toEqual(["report"]);
  expect(milestoneStatusKey(node("review", ["report"], []), [])).toBe("missingItem");
  expect(milestoneStatusKey(review, [review])).toBe("status.returned");
  expect(pendingSignoffs([review], "owner", "owner")).toEqual([]);
  expect(signoffHref("p", review, "old")).toContain("version=old");
  const submitted = item("new", "report");
  review.deliverables.push(submitted);
  expect(statusFor(review, [review])).toBe("attention");
  expect(pendingSignoffs([review], "owner", "owner").map((x) => x.item.id)).toEqual(["new"]);
  submitted.decisions = [decision("overall", "accepted")];
  expect(statusFor(review, [review])).toBe("accepted");
  const blocked = node("trailer", ["video"], [], ["budget"]);
  expect(nextMilestone([review, blocked])).toEqual(blocked);
  expect(nextMilestone([review])).toEqual(review);
  expect(nextMilestone([])).toBeUndefined();
});

it("keeps results assigned to their build and preview when opening an older playtest", () => {
  const build = item("b", "build", {
    source: "workbench",
    external_task_id: "run",
    decisions: [decision("overall", "accepted")],
  });
  const production = node("production", ["build"], [item("draft", "build"), build]);
  expect(signedWorkbenchBuild(production, "other")).toBeUndefined();
  expect(signedWorkbenchBuild(production, "run")).toEqual(build);
  const preview = item("page", "h5_preview", {
    external_task_id: "run",
    input_versions: { "production/build": "b" },
    reference_url: "https://play.test",
    decisions: [decision("gameplay", "returned")],
  });
  const next = item("bad", "h5_preview", { ...preview, id: "bad", reference_url: "file:///local" });
  const device = node("device", ["device_report"], [next, preview]);
  expect(buildPlaytest(device, build, "page")).toMatchObject({
    status: "issue",
    note: "review note",
  });
  preview.decisions = [decision("gameplay", "accepted")];
  expect(buildPlaytest(device, build)).toMatchObject({ status: "passed" });
  const result = item("result", "h5_issue", {
    external_task_id: "page",
    input_versions: { "production/build": "b" },
    summary: "Touch failed",
  });
  device.deliverables.push(result);
  expect(buildPlaytest(device, build, "result")).toMatchObject({
    status: "issue",
    note: "Touch failed",
  });
  device.deliverables.push(
    item("report", "device_report", { input_versions: { "production/build": "b" } }),
  );
  expect(pendingSignoffs([production, device], "owner", "owner").map((x) => x.item.id)).toEqual([
    "run",
  ]);
  expect(signoffHref("p", device, "run")).toContain("build=run");
  expect(buildPlaytest(device, { ...build, id: "other" })).toBeNull();
});
