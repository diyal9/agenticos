import { beforeEach, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { ApiError } from "@/lib/api-error";
import type { WorkflowRead } from "@/lib/workflows/types";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import {
  taskMilestoneTarget,
  eligibleTaskWorkflows,
  TaskWorkflowLauncher,
} from "./task-workflow-launcher";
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

const launcher = vi.hoisted(() => ({
  canRun: true,
  projectId: "project" as string | undefined,
  missingWorkspace: false,
  loading: false,
  catalogLoading: false,
  error: null as Error | null,
  catalogError: null as Error | null,
  empty: false,
  versionLoading: false,
  versionError: null as Error | null,
  entry: "trigger.manual",
  missingGraph: false,
  missingEntry: false,
  pending: false,
  startError: null as ApiError | null,
  refetch: vi.fn(),
  catalogRefetch: vi.fn(),
  versionRefetch: vi.fn(),
  reset: vi.fn(),
  start: vi.fn(),
}));
vi.mock("@/hooks/use-project-tasks", () => ({
  useProjectTaskWorkspace: () => ({
    data: launcher.missingWorkspace
      ? undefined
      : { can_run: launcher.canRun, project_id: launcher.projectId },
    startWorkflow: {
      mutate: launcher.start,
      isPending: launcher.pending,
      error: launcher.startError,
      reset: launcher.reset,
    },
  }),
}));
vi.mock("@/hooks/use-workflows", () => ({
  useWorkflows: () => ({
    workflows: launcher.empty ? [] : [flow("manual", "trigger.manual")],
    isLoading: launcher.loading,
    error: launcher.error,
    refetch: launcher.refetch,
  }),
  useWorkflowLaunchCatalog: () => ({
    data: { bindings: [{ project_id: "project", workflow_id: "manual", can_start: true }] },
    isLoading: launcher.catalogLoading,
    error: launcher.catalogError,
    refetch: launcher.catalogRefetch,
  }),
  useWorkflowVersion: () => ({
    version: launcher.missingGraph
      ? undefined
      : {
          graph: {
            entry_node_id: "entry",
            nodes: launcher.missingEntry
              ? []
              : [
                  {
                    id: "entry",
                    definition_id: launcher.entry,
                    config: { fields: [{ name: "idea", type: "text", required: true }] },
                  },
                ],
            edges: [],
            bindings: [],
            scopes: [],
          },
        },
    isLoading: launcher.versionLoading,
    error: launcher.versionError,
    refetch: launcher.versionRefetch,
  }),
}));
vi.mock("@/components/workflows/runs/start-run-dialog", () => ({
  StartRunDialog: (
    props: ComponentProps<
      typeof import("@/components/workflows/runs/start-run-dialog").StartRunDialog
    >,
  ) => (
    <section
      aria-label="Published start"
      data-busy={String(props.busy)}
      data-live={String(props.canRunLive)}
      data-test={String(props.canTest)}
    >
      {props.liveNotice}
      <output>{JSON.stringify(props.liveFields)}</output>
      <button onClick={() => props.onInputChange?.()}>Edit input</button>
      <button
        onClick={() => props.onStart({ mode: "real", input: { idea: "Preserved user idea" } })}
      >
        Submit published input
      </button>
      <button onClick={() => props.onOpenChange(true)}>Keep open</button>
      <button onClick={() => props.onOpenChange(false)}>Cancel start</button>
    </section>
  ),
}));
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(launcher, {
    canRun: true,
    projectId: "project",
    missingWorkspace: false,
    loading: false,
    catalogLoading: false,
    error: null,
    catalogError: null,
    empty: false,
    versionLoading: false,
    versionError: null,
    entry: "trigger.manual",
    missingGraph: false,
    missingEntry: false,
    pending: false,
    startError: null,
  });
});
const mountLauncher = () =>
  render(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
async function choosePublished() {
  await userEvent.click(screen.getByRole("button", { name: "Start a workflow" }));
  await userEvent.click(screen.getByRole("button", { name: "manual" }));
}
it("hides admission for absent workspaces and callers without run authority", () => {
  launcher.canRun = false;
  const view = mountLauncher();
  expect(screen.queryByRole("button", { name: "Start a workflow" })).not.toBeInTheDocument();
  launcher.missingWorkspace = true;
  view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
it.each(["loading", "catalogLoading"] as const)(
  "waits for %s without offering stale workflows",
  async (field) => {
    launcher[field] = true;
    mountLauncher();
    await userEvent.click(screen.getByRole("button", { name: "Start a workflow" }));
    expect(screen.queryByRole("button", { name: "manual" })).not.toBeInTheDocument();
    expect(launcher.start).not.toHaveBeenCalled();
  },
);
it.each(["error", "catalogError"] as const)(
  "retries both dependencies after %s and restores the picker",
  async (field) => {
    launcher[field] = new Error("Catalog unavailable");
    const view = mountLauncher();
    await userEvent.click(screen.getByRole("button", { name: "Start a workflow" }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(launcher.refetch).toHaveBeenCalledOnce();
    expect(launcher.catalogRefetch).toHaveBeenCalledOnce();
    launcher[field] = null;
    view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
    expect(screen.getByRole("button", { name: "manual" })).toBeInTheDocument();
  },
);
it.each(["project", undefined])(
  "offers authorized resource recovery only with a project (%s)",
  async (projectId) => {
    launcher.empty = true;
    launcher.projectId = projectId;
    mountLauncher();
    await userEvent.click(screen.getByRole("button", { name: "Start a workflow" }));
    expect(screen.getByText("No published manual workflow is available.")).toBeInTheDocument();
    if (projectId)
      expect(screen.getByRole("link")).toHaveAttribute("href", "/projects/project?tab=resources");
    else expect(screen.queryByRole("link")).not.toBeInTheDocument();
  },
);
it.each(["trigger.chat", "missing"])("refuses an unsupported published entry %s", async (entry) => {
  launcher.entry = entry;
  launcher.missingEntry = entry === "missing";
  mountLauncher();
  await choosePublished();
  expect(
    screen.getByText(
      "This published workflow does not have a default manual entry. Choose another workflow.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Published start" })).not.toBeInTheDocument();
  expect(launcher.start).not.toHaveBeenCalled();
});
it("loads and recovers the frozen published version without admitting a run", async () => {
  launcher.versionLoading = true;
  launcher.missingGraph = true;
  const view = mountLauncher();
  await choosePublished();
  expect(screen.queryByText(/no default manual entry/)).not.toBeInTheDocument();
  launcher.versionLoading = false;
  launcher.versionError = new Error("Version unavailable");
  view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(launcher.versionRefetch).toHaveBeenCalledOnce();
  launcher.versionError = null;
  launcher.missingGraph = false;
  view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
  expect(screen.getByRole("region", { name: "Published start" })).toHaveAttribute(
    "data-test",
    "false",
  );
  expect(launcher.start).not.toHaveBeenCalled();
});
it("keeps idempotency per unchanged input and refreshes it on edit before successful admission", async () => {
  const onStarted = vi.fn();
  render(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={onStarted} />);
  await choosePublished();
  await userEvent.click(screen.getByRole("button", { name: "Keep open" }));
  await userEvent.click(screen.getByRole("button", { name: "Submit published input" }));
  await userEvent.click(screen.getByRole("button", { name: "Submit published input" }));
  expect(launcher.start.mock.calls[0]?.[0]).toEqual({
    workflow_id: "manual",
    input: { idea: "Preserved user idea" },
    expected_revision: 7,
    client_request_id: expect.any(String),
  });
  expect(launcher.start.mock.calls[1]?.[0]).toEqual(launcher.start.mock.calls[0]?.[0]);
  await userEvent.click(screen.getByRole("button", { name: "Edit input" }));
  expect(launcher.reset).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Submit published input" }));
  expect(launcher.start.mock.calls[2]?.[0].client_request_id).not.toBe(
    launcher.start.mock.calls[0]?.[0].client_request_id,
  );
  const callbacks = launcher.start.mock.calls[2]?.[1];
  if (!callbacks) throw new Error("Missing admission callbacks");
  act(() => callbacks.onSuccess({ id: "new-run" }));
  expect(onStarted).toHaveBeenCalledWith("new-run");
  expect(screen.queryByRole("region", { name: "Published start" })).not.toBeInTheDocument();
});
it("shows a safe milestone recovery route, pending state, revoked authority and cancellation", async () => {
  launcher.startError = refused({ project_id: "project", node_key: "review" });
  launcher.pending = true;
  const view = mountLauncher();
  await choosePublished();
  expect(screen.getByRole("link", { name: "Open project milestone" })).toHaveAttribute(
    "href",
    "/projects/project?tab=workflow&node=review",
  );
  expect(screen.getByRole("region", { name: "Published start" })).toHaveAttribute(
    "data-busy",
    "true",
  );
  launcher.canRun = false;
  view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
  expect(screen.queryByRole("region", { name: "Published start" })).not.toBeInTheDocument();
  launcher.canRun = true;
  view.rerender(<TaskWorkflowLauncher taskId="task" revision={7} onStarted={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Cancel start" }));
  expect(screen.queryByRole("region", { name: "Published start" })).not.toBeInTheDocument();
  expect(launcher.start).not.toHaveBeenCalled();
});
it("rejects missing identities and non-string milestone keys", () => {
  expect(
    taskMilestoneTarget(refused({ project_id: "project", node_key: 1 }), "project"),
  ).toBeNull();
  expect(
    taskMilestoneTarget(refused({ project_id: "project", node_key: "review" }), undefined),
  ).toBeNull();
  expect(taskMilestoneTarget(new ApiError(409, "Conflict"), "project")).toBeNull();
});

it("keeps compatible legacy non-trigger entries startable", async () => {
  launcher.entry = "custom.operation";
  mountLauncher();
  await choosePublished();
  expect(screen.getByRole("region", { name: "Published start" })).toHaveAttribute(
    "data-live",
    "true",
  );
  await userEvent.click(screen.getByRole("button", { name: "Cancel start" }));
  expect(launcher.start).not.toHaveBeenCalled();
});
