import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api-error";
import { listRunApprovals } from "@/lib/workflows/approvals-api";

import { ProjectNativeRunView, ProjectWorkflowGraph } from "./project-native-run-view";

const state = vi.hoisted(() => ({
  run: null as null | Record<string, unknown>,
  graph: null as null | Record<string, unknown>,
  nodes: [] as Record<string, unknown>[],
  loading: false,
  error: null as Error | null,
  refetch: vi.fn(),
  canvas: vi.fn(),
  controls: vi.fn(),
  approvals: [] as Record<string, unknown>[],
  files: [] as Record<string, unknown>[],
  approvalQuery: vi.fn(),
  decide: vi.fn(),
  approvalAllowed: true,
  approvalLoading: false,
  approvalError: null as Error | null,
  approvalRefetch: vi.fn(),
}));

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRun: () => ({
    run: state.run,
    graph: state.graph,
    nodes: state.nodes,
    files: state.files,
    isLoading: state.loading,
    error: state.error,
    refetch: state.refetch,
  }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => state.approvalAllowed }),
}));
vi.mock("@/hooks/use-workflow-approvals", () => ({
  useDecideWorkflowApproval: () => ({ isPending: false, mutate: state.decide }),
}));
vi.mock("@/lib/workflows/approvals-api", () => ({ listRunApprovals: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    state.approvalQuery(options);
    return {
      data: { items: state.approvals },
      isLoading: state.approvalLoading,
      error: state.approvalError,
      refetch: state.approvalRefetch,
    };
  },
}));
vi.mock("@/components/runs/workflow-approvals-card", () => ({
  StepApprovalRow: ({
    approval,
    onDecide,
  }: {
    approval: { id: string };
    onDecide: (approved: boolean) => void;
  }) => <button onClick={() => onDecide(true)}>Decide {approval.id}</button>,
}));
vi.mock("@xyflow/react", () => ({
  ReactFlow: ({
    nodes,
    edges,
    onNodeClick,
    minZoom,
    fitViewOptions,
    children,
  }: {
    nodes: Array<{ id: string; data: { label: ReactNode } }>;
    edges: Array<{ source: string; target: string }>;
    onNodeClick: (_event: unknown, node: { id: string }) => void;
    minZoom: number;
    fitViewOptions: { minZoom: number; padding: number };
    children: ReactNode;
  }) => {
    state.canvas(nodes, edges, minZoom, fitViewOptions);
    return (
      <div data-testid="run-graph">
        {children}
        {nodes.map((node) => (
          <button key={node.id} onClick={() => onNodeClick({}, node)}>
            {node.data.label}
          </button>
        ))}
      </div>
    );
  },
  Background: () => null,
  Controls: ({ fitViewOptions }: { fitViewOptions: { minZoom: number; padding: number } }) => {
    state.controls(fitViewOptions);
    return null;
  },
}));
vi.mock("@/components/workflows/runs/run-status", () => ({
  NodeRunStatusLabel: ({ status }: { status: string }) => <span>{status}</span>,
  WorkflowRunStatusBadge: ({ status }: { status: string }) => <span>{status}</span>,
}));
vi.mock("@/components/workflows/node-editor/approval-verdict", () => ({
  ApprovalVerdict: ({ approval }: { approval: { status: string } }) => (
    <span>approval:{approval.status}</span>
  ),
}));
vi.mock("@/components/workflows/runs/run-answer", () => ({
  RunAnswer: ({ output }: { output: unknown }) => <pre>{JSON.stringify(output)}</pre>,
}));
vi.mock("@/components/workflows/runs/run-files", () => ({
  RunFiles: ({ files }: { files: { filename: string }[] }) => (
    <div>{files.map((file) => file.filename).join(", ")}</div>
  ),
}));
vi.mock("@/components/workflows/runs/run-handoff", () => ({ RunHandoff: () => null }));
vi.mock("@/components/workflows/runs/run-questions", () => ({
  WorkflowRunQuestions: () => (
    <div data-testid="run-questions">
      <textarea aria-label="question-answer" />
    </div>
  ),
}));
vi.mock("@/components/ui/json-view", () => ({
  JsonView: ({ value }: { value: unknown }) => <pre>{JSON.stringify(value)}</pre>,
}));
vi.mock("@/components/states", () => ({
  ErrorState: ({
    description,
    cta,
  }: {
    description: string;
    cta: { label: string; onClick: () => void };
  }) => (
    <div role="alert">
      {description}
      <button onClick={cta.onClick}>{cta.label}</button>
    </div>
  ),
  LoadingState: () => <div role="status">Loading</div>,
}));

const graph = {
  entry_node_id: "first",
  nodes: [
    {
      id: "first",
      definition_id: "agent",
      definition_version: 1,
      label: "Plan",
      layout: { x: 0, y: 0 },
      config: { credential: "private-config" },
    },
    {
      id: "second",
      definition_id: "approval",
      definition_version: 1,
      label: "Review",
      layout: { x: 240, y: 0 },
      config: {},
    },
  ],
  edges: [
    {
      id: "link",
      source_node_id: "first",
      source_port: "out",
      target_node_id: "second",
      target_port: "in",
    },
  ],
  bindings: [],
  scopes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  state.run = {
    id: "run-1",
    workflow_id: "workflow-1",
    status: "succeeded",
    output: { accepted: true },
  };
  state.graph = graph;
  state.nodes = [
    {
      id: "step-1",
      node_instance_id: "first",
      scope_path: [],
      status: "succeeded",
      attempts: 1,
      output: { draft: "ready" },
      error: null,
    },
    {
      id: "step-2",
      node_instance_id: "second",
      scope_path: [],
      status: "succeeded",
      attempts: 1,
      output: { final: "yes" },
      error: null,
      approval: { status: "approved" },
    },
  ];
  state.loading = false;
  state.error = null;
  state.approvals = [];
  state.files = [];
  state.approvalAllowed = true;
  state.approvalLoading = false;
  state.approvalError = null;
});

it("draws the native run graph and inspects the selected node without editor actions", () => {
  render(<ProjectNativeRunView runId="run-1" />);
  const [nodes, edges] = state.canvas.mock.lastCall!;
  expect(
    nodes.map((node: { id: string; position: { x: number } }) => [node.id, node.position.x]),
  ).toEqual([
    ["first", 0],
    ["second", 240],
  ]);
  expect(edges).toEqual([{ id: "link", source: "first", target: "second", type: "smoothstep" }]);
  expect(screen.getByRole("link", { name: "openRun" })).toHaveAttribute(
    "href",
    "/workflows/workflow-1/runs/run-1",
  );
  fireEvent.click(screen.getByRole("button", { name: /Review/ }));
  expect(screen.getByRole("combobox", { name: "selectNode" })).toHaveFocus();
  expect(screen.getByText("approval:approved")).toBeInTheDocument();
  expect(screen.getByText("inputUnavailable")).toBeInTheDocument();
  expect(screen.getByText('{"final":"yes"}')).toBeInTheDocument();
  expect(screen.queryByText(/private-config/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /start|cancel|approve|retry/i }),
  ).not.toBeInTheDocument();
});

it("renders a published definition without invented run status and reports selected nodes", () => {
  const selected = vi.fn();
  render(<ProjectWorkflowGraph graph={graph} onNodeSelect={selected} />);
  expect(screen.getByTestId("run-graph")).toHaveTextContent("Plan");
  expect(screen.queryByText("succeeded")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  expect(selected).toHaveBeenCalledWith("second");
});

it("honors a controlled node selection from the task workspace", () => {
  const selected = vi.fn();
  const view = render(
    <ProjectNativeRunView
      runId="run-1"
      detailsOnly
      selectedNodeId="first"
      onNodeSelect={selected}
    />,
  );
  expect(screen.getByText('{"draft":"ready"}')).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "selectNode" }), {
    target: { value: "second" },
  });
  expect(selected).toHaveBeenCalledWith("second");
  expect(screen.getByText('{"draft":"ready"}')).toBeInTheDocument();
  view.rerender(
    <ProjectNativeRunView
      runId="run-1"
      detailsOnly
      selectedNodeId="second"
      onNodeSelect={selected}
    />,
  );
  expect(screen.getByText('{"final":"yes"}')).toBeInTheDocument();
});
it("offers authorized run artifacts beside the answer in delivery details", () => {
  state.files = [{ id: "file-1", filename: "report.pdf" }];
  render(<ProjectNativeRunView runId="run-1" detailsOnly />);
  expect(screen.getByText("report.pdf")).toBeInTheDocument();
});

it("opens details on demand and preserves unsent native input when hidden", () => {
  render(<ProjectNativeRunView runId="run-1" />);
  const toggle = screen.getByRole("button", { name: "details" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("region", { name: "details" })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("region", { name: "details" })).toBeVisible();
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const input = screen.getByRole("textbox", { name: "question-answer" });
  fireEvent.change(input, { target: { value: "Unsubmitted answer" } });
  input.focus();
  fireEvent.keyDown(input, { key: "Escape" });
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("textbox", { name: "question-answer" })).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByRole("textbox", { name: "question-answer" })).toBe(input);
  expect(input).toHaveValue("Unsubmitted answer");
});

it("fits every node in a narrow project canvas, including after Fit View", () => {
  state.graph = {
    ...graph,
    nodes: Array.from({ length: 5 }, (_, index) => ({
      ...graph.nodes[0],
      id: `node-${index}`,
      layout: { x: index * 240, y: 0 },
    })),
    edges: [],
  };
  render(<ProjectNativeRunView runId="run-1" />);
  const [nodes, , minZoom, initialFit] = state.canvas.mock.lastCall!;
  const controlFit = state.controls.mock.lastCall?.[0];
  expect(nodes).toHaveLength(5);
  // Five 180px cards with 240px spacing span 1140px. At 345px the
  // required fit is below React Flow's 0.5 default, even before padding.
  const neededZoom = 345 / (4 * 240 + 180);
  expect(neededZoom).toBeLessThan(0.5);
  expect(minZoom).toBeLessThan(neededZoom);
  expect(initialFit.minZoom).toBe(minZoom);
  expect(controlFit).toEqual(initialFit);
});

it("waits for a visible inspector before mounting the canvas without replacing native inputs", () => {
  const view = render(<ProjectNativeRunView runId="run-1" detailsOnly graphActive={false} />);
  const input = screen.getByRole("textbox", { name: "question-answer" });
  fireEvent.change(input, { target: { value: "Keep while canvas is closed" } });
  expect(screen.queryByTestId("run-graph")).not.toBeInTheDocument();
  view.rerender(<ProjectNativeRunView runId="run-1" graphActive={false} />);
  expect(screen.queryByTestId("run-graph")).not.toBeInTheDocument();
  view.rerender(<ProjectNativeRunView runId="run-1" graphActive />);
  expect(screen.getByTestId("run-graph")).toBeInTheDocument();
  view.rerender(<ProjectNativeRunView runId="run-1" detailsOnly graphActive={false} />);
  expect(screen.queryByTestId("run-graph")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "question-answer" })).toBe(input);
  expect(input).toHaveValue("Keep while canvas is closed");
});

it("shows only selectable run details beside a mounted task chat", () => {
  state.nodes[1] = { ...state.nodes[1], status: "waiting" };
  render(<ProjectNativeRunView runId="run-1" detailsOnly />);
  expect(screen.queryByTestId("run-graph")).not.toBeInTheDocument();
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "selectNode" })).toHaveValue("second");
  expect(screen.getByText('{"final":"yes"}')).toBeInTheDocument();
  expect(screen.getByTestId("run-questions")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox", { name: "selectNode" }), {
    target: { value: "first" },
  });
  expect(screen.getByText('{"draft":"ready"}')).toBeInTheDocument();
  expect(screen.queryByText('{"final":"yes"}')).not.toBeInTheDocument();
});

it("keeps native question and pending approval entrypoints without deciding for the user", () => {
  state.nodes[1] = { ...state.nodes[1], approval: { status: "pending" } };
  state.approvals = [{ id: "approval-1", status: "pending", workflow_run_id: "run-1" }];
  render(<ProjectNativeRunView runId="run-1" />);
  expect(screen.getByTestId("run-questions")).toBeInTheDocument();
  expect(state.approvalQuery.mock.lastCall?.[0].queryKey).toContain("run-1");
  fireEvent.click(screen.getByRole("button", { name: "details" }));
  fireEvent.click(screen.getByRole("button", { name: "Decide approval-1" }));
  expect(state.decide).toHaveBeenCalledWith({
    id: "approval-1",
    approved: true,
    final: undefined,
    choice: undefined,
    note: undefined,
  });
});

it("distinguishes no run, loading, failure and an empty run graph", () => {
  const view = render(<ProjectNativeRunView runId="" />);
  expect(screen.getByText("noRun")).toBeInTheDocument();
  state.loading = true;
  view.rerender(<ProjectNativeRunView runId="run-1" />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  state.loading = false;
  state.error = new Error("unavailable");
  view.rerender(<ProjectNativeRunView runId="run-1" />);
  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  expect(state.refetch).toHaveBeenCalledOnce();
  state.error = null;
  state.graph = { ...graph, nodes: [], edges: [] };
  view.rerender(<ProjectNativeRunView runId="run-1" />);
  expect(screen.getByText("noGraph")).toBeInTheDocument();
});

it("keeps recorded workflow failure code, message and details inspectable", () => {
  const first = state.nodes[0];
  if (!first) throw new Error("The fixture must provide a node run");
  const problem = {
    code: "NODE_FAILED",
    message: "Recorded node failure",
    details: { checkpoint: "delivery-check" },
  };
  state.nodes = [{ ...first, status: "failed", output: null, error: problem }];
  render(<ProjectNativeRunView runId="run-1" />);
  fireEvent.click(screen.getByRole("button", { name: /Plan/ }));
  expect(screen.getByRole("alert")).toHaveTextContent(JSON.stringify(problem));
});

it("still localizes a refused run request instead of displaying its raw BFF message", () => {
  state.error = new ApiError(503, "Do not display raw refusal", { code: "BACKEND_UNAVAILABLE" });
  render(<ProjectNativeRunView runId="run-1" />);
  expect(screen.getByRole("alert")).toHaveTextContent("backendUnavailable");
  expect(screen.queryByText("Do not display raw refusal")).not.toBeInTheDocument();
});

it("keeps approval lookup scoped to this run and distinguishes loading, retry and permission refusal", async () => {
  state.approvalLoading = true;
  const view = render(<ProjectNativeRunView runId="run-1" detailsOnly />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  const options = state.approvalQuery.mock.lastCall?.[0] as {
    queryFn: () => Promise<unknown>;
    enabled: boolean;
  };
  await options.queryFn();
  expect(listRunApprovals).toHaveBeenCalledWith("run-1");
  expect(options.enabled).toBe(true);
  state.approvalLoading = false;
  state.approvalError = new Error("Approval read refused");
  view.rerender(<ProjectNativeRunView runId="run-1" detailsOnly />);
  fireEvent.click(screen.getByRole("button", { name: "retry" }));
  expect(state.approvalRefetch).toHaveBeenCalledOnce();
  state.approvalAllowed = false;
  view.rerender(<ProjectNativeRunView runId="run-1" detailsOnly />);
  expect(screen.queryByRole("button", { name: "retry" })).toBeNull();
  expect(state.approvalQuery.mock.lastCall?.[0].enabled).toBe(false);
  expect(state.decide).not.toHaveBeenCalled();
});

it("ignores unrelated or consumed keys while native inspector input is open", () => {
  render(<ProjectNativeRunView runId="run-1" />);
  const toggle = screen.getByRole("button", { name: "details" });
  fireEvent.click(toggle);
  const input = screen.getByRole("textbox", { name: "question-answer" });
  input.focus();
  fireEvent.keyDown(input, { key: "Enter" });
  const prevented = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  prevented.preventDefault();
  fireEvent(input, prevented);
  toggle.focus();
  fireEvent.keyDown(toggle, { key: "Escape" });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("textbox", { name: "question-answer" })).toBeVisible();
});

it("uses a definition's safe labels and edges even before any run has reached its nodes", () => {
  const definition = {
    ...graph,
    nodes: [
      { ...graph.nodes[0]!, label: " ", layout: { x: 0, y: 0, width: 210, height: 80 } },
      graph.nodes[1]!,
    ],
    edges: [{ ...graph.edges[0]!, id: "" }],
  };
  render(<ProjectWorkflowGraph graph={definition} />);
  expect(screen.getByRole("button", { name: "agent" })).toBeVisible();
  expect(state.canvas.mock.lastCall?.[1][0].id).toBe("edge-0");
  fireEvent.click(screen.getByRole("button", { name: "agent" }));
});
