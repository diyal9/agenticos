import { expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
import type { WorkflowRead } from "@/lib/workflows/types";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import { taskMilestoneTarget, eligibleTaskWorkflows } from "./task-workflow-launcher";
const refused = (details: Record<string, unknown>, status = 409) =>
  new ApiError(status, "phase gate", {
    error: { code: "CONFLICT", message: "phase gate", details },
  });
it("constructs only this authorized project's known phase route, never a server URL", () => {
  expect(
    taskMilestoneTarget(
      refused({ project_id: "project", node_key: "prototype", url: "https://other.invalid" }),
      "project",
    ),
  ).toBe("/projects/project?tab=workflow&node=prototype");
  expect(
    taskMilestoneTarget(refused({ project_id: "other", node_key: "prototype" }), "project"),
  ).toBeNull();
  expect(
    taskMilestoneTarget(refused({ project_id: "project", node_key: "../../admin" }), "project"),
  ).toBeNull();
  expect(
    taskMilestoneTarget(refused({ project_id: "project", node_key: "prototype" }, 403), "project"),
  ).toBeNull();
  expect(taskMilestoneTarget(new Error("offline"), "project")).toBeNull();
});
function flow(id: string, trigger: string | null): WorkflowRead {
  return {
    id,
    name: id,
    slug: id,
    description: null,
    status: "published",
    visibility: "private",
    owner_user_id: null,
    current_version_id: "v1",
    live_trigger: trigger,
    tags: [],
    trigger_active: null,
    draft_revision: 0,
    entry_node: null,
    step_count: 2,
    last_run: null,
    created_at: null,
    updated_at: null,
  };
}
it("offers only linked project run grants and a default manual or compatible legacy entry", () => {
  const ids = [
    "manual",
    "mixed-manual",
    "mixed-chat",
    "legacy",
    "api",
    "webhook",
    "other-project",
    "refused",
    "unlinked",
  ];
  const rows = ids.map((id) =>
    flow(
      id,
      id === "manual" ||
        id === "mixed-manual" ||
        id === "other-project" ||
        id === "refused" ||
        id === "unlinked"
        ? "trigger.manual"
        : id === "legacy"
          ? null
          : id === "mixed-chat"
            ? "trigger.chat"
            : id === "api"
              ? "trigger.api"
              : "trigger.webhook",
    ),
  );
  rows[1]!.live_triggers = ["trigger.manual", "trigger.api"];
  rows[2]!.live_triggers = ["trigger.chat", "trigger.manual"];
  const bindings: WorkflowProjectBinding[] = ids
    .filter((id) => id !== "unlinked")
    .map((id) => ({
      workflow_id: id,
      project_id: id === "other-project" ? "other" : "project",
      project_name: "Project",
      can_start: id !== "refused",
      is_entrypoint: false,
      active_run: null,
      latest_result: null,
      unscoped_active_run: null,
      unscoped_result: null,
    }));
  expect(eligibleTaskWorkflows(rows, bindings, "project").map((row) => row.id)).toEqual([
    "manual",
    "mixed-manual",
    "legacy",
  ]);
  expect(eligibleTaskWorkflows(rows, undefined, "project")).toEqual([]);
});
