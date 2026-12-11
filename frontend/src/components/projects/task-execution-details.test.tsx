import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type {
  WorkflowGraph,
  WorkflowNodeRunRead,
  WorkflowRunRead,
  WorkflowRunFile,
  WorkflowLogEntry,
} from "@/lib/workflows/types";
import type { WorkflowRunEvent } from "@/lib/workflows/run-events-api";
import { ApiError } from "@/lib/api-error";
import { TaskExecutionDetails, type TaskExecutionDetailsProps } from "./task-execution-details";

const state = vi.hoisted(() => ({
  run: null as WorkflowRunRead | null,
  graph: null as WorkflowGraph | null,
  nodes: [] as WorkflowNodeRunRead[],
  files: [] as WorkflowRunFile[],
  logs: [] as WorkflowLogEntry[],
  events: [] as WorkflowRunEvent[],
  isLoading: false,
  error: null as Error | null,
  logsError: null as Error | null,
  eventsError: null as Error | null,
  eventsLoading: false,
  refetch: vi.fn(),
  refetchEvents: vi.fn(),
}));
vi.mock("@/hooks/use-workflow-runs", () => ({ useWorkflowRun: () => state }));
vi.mock("@/hooks/use-task-run-events", () => ({
  useTaskRunEvents: () => ({
    events: state.events,
    error: state.eventsError,
    isLoading: state.eventsLoading,
    refetch: state.refetchEvents,
  }),
}));
vi.mock("next-intl", () => ({
  useLocale: () => "en",
  useTranslations: () => Object.assign((key: string) => key, { has: () => false }),
}));

const at = "2026-12-10T10:00:00Z";
function nodeRow(id: string, patch: Partial<WorkflowNodeRunRead> = {}): WorkflowNodeRunRead {
  return {
    id,
    node_instance_id: "node-a",
    scope_path: [],
    status: "succeeded",
    waiting_reason: null,
    attempts: 1,
    cost: 0,
    error: null,
    output: null,
    last_attempt_status: "completed",
    late_output: null,
    started_at: at,
    ended_at: at,
    ...patch,
  };
}
function file(id: string, producer: string | null): WorkflowRunFile {
  return {
    id,
    filename: `${id}.txt`,
    content_type: "text/plain",
    byte_size: 10,
    producing_node_run_id: producer,
    created_at: at,
  };
}
function event(
  id: string,
  nodeRunId: string | null,
  payload: Record<string, unknown> = {},
): WorkflowRunEvent {
  return {
    id,
    seq: Number(id.replace("event-", "")),
    kind: `event-kind-${id}`,
    node_run_id: nodeRunId,
    payload,
    created_at: at,
  };
}
function mount(patch: Partial<TaskExecutionDetailsProps> = {}) {
  const props: TaskExecutionDetailsProps = {
    runId: "run",
    selectedNodeId: "node-a",
    onNodeSelect: vi.fn(),
    tab: "properties",
    onOpenDelivery: vi.fn(),
    ...patch,
  };
  return { ...render(<TaskExecutionDetails {...props} />), props };
}
beforeEach(() => {
  vi.clearAllMocks();
  state.run = {
    id: "run",
    workflow_id: "workflow",
    workflow_version_id: "version",
    mode: "real",
    status: "succeeded",
    triggered_by: "user",
    budget_limit: null,
    spent_cost: 0,
    cost_is_partial: false,
    deadline_at: null,
    paused_reason: null,
    error: null,
    output: { text: "Whole run answer" },
    root_run_id: "run",
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    can_cancel: false,
    started_at: at,
    ended_at: at,
    created_at: at,
  };
  state.graph = {
    entry_node_id: "node-a",
    nodes: [
      {
        id: "node-a",
        definition_id: "core.prompt",
        definition_version: 3,
        label: "Frozen prompt",
        layout: { x: 0, y: 0 },
        config: { instruction: "Frozen instruction" },
        notes: "Saved node notes",
        policy: { timeout_seconds: 15 },
      },
      {
        id: "node-b",
        definition_id: "core.output",
        definition_version: 1,
        label: "Frozen output",
        layout: { x: 100, y: 0 },
        config: {},
      },
    ],
    edges: [],
    scopes: [],
    bindings: [
      {
        target_node_id: "node-a",
        target_field: "prompt",
        source: { kind: "literal", value: "Bound instruction" },
      },
    ],
  };
  state.nodes = [nodeRow("row-a")];
  state.files = [];
  state.logs = [];
  state.events = [];
  state.isLoading = false;
  state.error = null;
  state.logsError = null;
  state.eventsError = null;
  state.eventsLoading = false;
});

it("shows the frozen definition, notes and policy separately from unavailable actual input, and changes the controlled node", () => {
  const { props, rerender } = mount();
  expect(screen.getByText("core.prompt@3")).toBeTruthy();
  expect(screen.getByText("Saved node notes")).toBeTruthy();
  expect(screen.getByText("policySection").closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("configuration").closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("bindings").closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("inputUnavailable")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "node-b" } });
  expect(props.onNodeSelect).toHaveBeenCalledExactlyOnceWith("node-b");
  rerender(<TaskExecutionDetails {...props} selectedNodeId="node-b" />);
  expect(screen.getByText("core.output@1")).toBeTruthy();
  expect(screen.queryByText("Saved node notes")).toBeNull();
  expect(screen.getByText("nodeStatus.notReached")).toBeTruthy();
});

it("renders only non-null node outputs and matches files against every execution row for the selected node", () => {
  state.nodes = [
    nodeRow("row-a"),
    nodeRow("row-a2", { output: { text: "Actual selected node output" }, attempts: 2 }),
    nodeRow("row-b", { node_instance_id: "node-b", output: { text: "Other node output" } }),
  ];
  state.files = [
    file("first", "row-a"),
    file("second", "row-a2"),
    file("other", "row-b"),
    file("unscoped", null),
  ];
  const { props } = mount({ tab: "deliverables" });
  expect(screen.getByText("Actual selected node output", { selector: "p" })).toBeTruthy();
  expect(screen.queryByText("Other node output")).toBeNull();
  expect(screen.queryByText("noNodeOutput")).toBeNull();
  expect(screen.getByText("first.txt")).toBeTruthy();
  expect(screen.getByText("second.txt")).toBeTruthy();
  expect(screen.queryByText("other.txt")).toBeNull();
  expect(screen.getByText("unscoped.txt")).toBeTruthy();
  expect(screen.getByText("runFilesScope")).toBeTruthy();
  expect(props.onOpenDelivery).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "viewDelivery" }));
  expect(props.onOpenDelivery).toHaveBeenCalledOnce();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("distinguishes all-null selected outputs from whole-run output and labels whole-run files accurately", () => {
  const { rerender, props } = mount({ tab: "deliverables" });
  expect(screen.getByText("noNodeOutput")).toBeTruthy();
  expect(screen.queryByText("Whole run answer")).toBeNull();
  state.files = [file("assigned", "row-a")];
  rerender(<TaskExecutionDetails {...props} selectedNodeId={null} />);
  expect(screen.getByText("Whole run answer", { selector: "p" })).toBeTruthy();
  expect(screen.getByText("runFiles")).toBeTruthy();
  expect(screen.queryByText("runFilesScope")).toBeNull();
  expect(screen.getByText("assigned.txt")).toBeTruthy();
});

it("preserves separate real execution rows and scoped events without rendering arbitrary event payload", () => {
  state.nodes = [
    nodeRow("row-a", { scope_path: [{ action: "first", index: 0 }] }),
    nodeRow("row-a2", {
      attempts: 2,
      scope_path: [{ action: "second", index: 1 }],
      status: "failed",
      error: {
        code: "NODE_FAILED",
        message: "Recorded failure",
        details: { checkpoint: "trace-check" },
      },
    }),
  ];
  state.events = [
    event("event-1", "row-a", { attempt_no: 1, secret: "never-render-payload" }),
    event("event-2", "row-a2", { attempt_no: 2 }),
    event("event-3", "other", { attempt_no: 3 }),
  ];
  const { container } = mount({ tab: "trace" });
  const rows = container.querySelectorAll("[data-node-run]");
  expect(rows).toHaveLength(2);
  expect(within(rows[0] as HTMLElement).getByText("row-a")).toBeTruthy();
  expect(within(rows[1] as HTMLElement).getByText("Recorded failure")).toBeTruthy();
  expect(within(rows[1] as HTMLElement).getByRole("alert")).toHaveTextContent("NODE_FAILED");
  expect(within(rows[1] as HTMLElement).getByRole("alert")).toHaveTextContent("trace-check");
  expect(screen.getByText("event-kind-event-1")).toBeTruthy();
  expect(screen.getByText("event-kind-event-2")).toBeTruthy();
  expect(screen.queryByText("event-kind-event-3")).toBeNull();
  expect(screen.queryByText("never-render-payload")).toBeNull();
  expect(screen.getByText("traceScopeHint")).toBeTruthy();
});

it("shows failed event and log reads with retries instead of an empty-success message or raw protocol code", () => {
  state.nodes = [];
  state.eventsError = new Error("TASK_EVENTS_INVALID_CURSOR");
  state.logsError = new Error("Log request failed");
  mount({ tab: "trace" });
  expect(screen.getByText("traceFailed")).toBeTruthy();
  expect(screen.queryByText("TASK_EVENTS_INVALID_CURSOR")).toBeNull();
  expect(screen.queryByText("noTrace")).toBeNull();
  expect(screen.queryByText("logsEmpty")).toBeNull();
  const retries = screen.getAllByRole("button", { name: "retry" });
  const [retryEvents, retryLogs] = retries;
  if (!retryEvents || !retryLogs) throw new Error("Both retry controls must be available");
  fireEvent.click(retryEvents);
  fireEvent.click(retryLogs);
  expect(state.refetchEvents).toHaveBeenCalledOnce();
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("shows a genuine empty trace only after events and logs have loaded successfully", () => {
  state.nodes = [];
  mount({ tab: "trace" });
  expect(screen.getByText("noTrace")).toBeTruthy();
  expect(screen.getByText("logsEmpty")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("lets a node-filtered inspector return to the whole run explicitly", () => {
  const { props } = mount({ tab: "trace" });
  fireEvent.change(screen.getByRole("combobox", { name: "chooseNode" }), { target: { value: "" } });
  expect(props.onNodeSelect).toHaveBeenCalledWith(null);
});

it.each(["__proto__", "constructor", "toString"])(
  "renders an unknown inherited event identifier safely: %s",
  (kind) => {
    state.events = [{ ...event("event-1", "row-a"), kind }];
    mount({ tab: "trace" });
    expect(screen.getByText(kind)).toBeInTheDocument();
  },
);

it("keeps request refusal localization separate from stored node failure data", () => {
  state.error = new ApiError(503, "Do not display raw refusal", { code: "BACKEND_UNAVAILABLE" });
  mount({ tab: "trace" });
  expect(screen.getByRole("alert")).toHaveTextContent("backendUnavailable");
  expect(screen.queryByText("Do not display raw refusal")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("distinguishes pending data from a genuinely missing run", () => {
  state.isLoading = true;
  const { props, rerender } = mount();
  expect(screen.getByRole("status")).toBeVisible();
  state.isLoading = false;
  state.run = null;
  rerender(<TaskExecutionDetails {...props} />);
  expect(screen.getByText("noRun")).toBeVisible();
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("shows real logs only for the selected node and tolerates an unfinished execution timestamp", () => {
  state.nodes = [nodeRow("row-a", { started_at: null, ended_at: null, last_attempt_status: null })];
  state.logs = [
    {
      id: "matching",
      workflow_id: "workflow",
      run_id: "run",
      node_instance_id: "node-a",
      step_label: "Frozen prompt",
      status: "succeeded",
      is_test: false,
      is_pinned: false,
      created_at: at,
      outcome: "out",
      message: "Selected node log",
    },
    {
      id: "other",
      workflow_id: "workflow",
      run_id: "run",
      node_instance_id: "node-b",
      step_label: "Frozen output",
      status: "failed",
      is_test: false,
      is_pinned: false,
      created_at: at,
      outcome: "error",
      message: "Other node log",
    },
  ];
  mount({ tab: "trace" });
  expect(screen.getByText("Selected node log")).toBeVisible();
  expect(screen.queryByText("Other node log")).toBeNull();
  expect(screen.getAllByText("—")).toHaveLength(2);
});

it.each([0, -1, 1.5, Number.NaN, "1"])(
  "does not present an invalid attempt counter as execution evidence: %s",
  (attempt) => {
    state.events = [event("event-1", "row-a", { attempt_no: attempt })];
    mount({ tab: "trace" });
    const eventItem = screen.getByText("event-kind-event-1").closest("li");
    expect(eventItem).not.toHaveTextContent("attempts");
  },
);

it("includes run-level events and other-node logs only when the whole run is selected", () => {
  state.events = [
    { ...event("event-1", null), kind: "run_started" },
    { ...event("event-2", "row-a", { attempt_no: 1 }), kind: "node_completed" },
  ];
  state.logs = [
    {
      id: "other-log",
      workflow_id: "workflow",
      run_id: "run",
      node_instance_id: "node-b",
      step_label: "Frozen output",
      status: "succeeded",
      is_test: false,
      is_pinned: false,
      created_at: at,
      outcome: "out",
      message: "Other step in whole-run view",
    },
  ];
  const { props, rerender } = mount({ tab: "trace" });
  expect(screen.getByText("eventKinds.node_completed")).toBeVisible();
  expect(screen.queryByText("eventKinds.run_started")).toBeNull();
  expect(screen.queryByText("Other step in whole-run view")).toBeNull();
  rerender(<TaskExecutionDetails {...props} selectedNodeId={null} />);
  expect(screen.getByText("eventKinds.run_started")).toBeVisible();
  expect(screen.getByText("Other step in whole-run view")).toBeVisible();
});

it("waits for event reads instead of presenting a successful empty execution trace", () => {
  state.nodes = [];
  state.eventsLoading = true;
  mount({ tab: "trace", selectedNodeId: null });
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByText("noTrace")).toBeNull();
});
