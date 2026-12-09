import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { useMilestoneWorkflow } from "@/hooks/use-project-flow";
import { MilestoneNativeResults, MilestoneNativeWorkflow } from "./milestone-native-workflow";

const state = vi.hoisted(() => ({
  start: vi.fn(),
  decide: vi.fn(),
  download: vi.fn(),
  list: vi.fn(),
  error: null as Error | null,
  available: true,
  emptyRunList: false,
  fallbackLabels: false,
  startError: null as Error | null,
  configured: true,
  canDecide: true,
}));
vi.mock("@/hooks/use-project-flow", () => ({
  useMilestoneWorkflow: () => ({
    query: {
      data: state.configured
        ? { name: "Ship", run_ids: state.emptyRunList ? [] : ["run-a", "run-b"] }
        : null,
    },
    start: { mutate: state.start, error: state.startError },
  }),
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRun: () => ({
    run: state.available
      ? {
          id: "run-a",
          workflow_id: "wf",
          status: "waiting_approval",
          error: { code: "declined", message: "sample" },
          output: { result: "sample" },
        }
      : null,
    nodes: [
      { id: "step", node_instance_id: "named", status: "succeeded", output: { count: 1 } },
      { id: "skip", node_instance_id: "skip", status: "skipped" },
    ],
    graph: state.fallbackLabels ? null : { nodes: [{ id: "named", label: "Validate" }] },
    files: [{ id: "file", filename: state.fallbackLabels ? null : "result.txt" }],
    error: state.error,
  }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => state.canDecide }),
}));
vi.mock("@/hooks/use-workflow-approvals", () => ({
  useDecideWorkflowApproval: () => ({ mutate: state.decide }),
}));
vi.mock("@/lib/workflows/runs-api", () => ({ downloadWorkflowRunFile: state.download }));
vi.mock("@/lib/workflows/approvals-api", () => ({ listRunApprovals: state.list }));
vi.mock("@/components/workflows/runs/run-handoff", () => ({ RunHandoff: () => null }));
vi.mock("@/components/runs/workflow-approvals-card", () => ({
  StepApprovalRow: ({
    onDecide,
  }: {
    onDecide: (approved: boolean, final: boolean, choice: string, note: string) => void;
  }) => <button onClick={() => onDecide(true, true, "ok", "reviewed")}>Approve sample</button>,
  DecidedWorkflowApproval: () => <span>Decided sample</span>,
}));
beforeEach(() => {
  vi.clearAllMocks();
  state.available = true;
  state.configured = true;
  state.canDecide = true;
  state.error = null;
  state.emptyRunList = false;
  state.fallbackLabels = false;
  state.startError = null;
});
it("starts a bound workflow and opens a selected or newly created run", () => {
  const select = vi.fn();
  function Host({ runId }: { runId: string | null }) {
    const binding = useMilestoneWorkflow("launch", "production");
    return (
      <MilestoneNativeWorkflow
        binding={binding}
        canStart
        runId={runId}
        selectRun={select}
        buildSigned={false}
      />
    );
  }
  state.configured = false;
  const view = render(<Host runId={null} />);
  expect(view.container).toBeEmptyDOMElement();
  state.configured = true;
  view.rerender(<Host runId={null} />);
  const [brief, ref] = screen.getAllByRole("textbox");
  fireEvent.change(brief!, { target: { value: "  Produce a build  " } });
  fireEvent.change(ref!, { target: { value: "ref-3" } });
  fireEvent.submit(brief!.closest("form")!);
  expect(state.start.mock.lastCall?.[0]).toEqual({ brief: "Produce a build", reference: "ref-3" });
  state.start.mock.lastCall?.[1].onSuccess({ id: "new-run" });
  expect(select).toHaveBeenCalledWith("new-run");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "run-b" } });
  expect(select).toHaveBeenCalledWith("run-b");
  state.available = false;
  view.rerender(<Host runId="run-b" />);
  expect(screen.queryByRole("link")).toBeNull();
  state.error = new Error("offline");
  view.rerender(<Host runId="run-b" />);
  expect(screen.getByRole("alert")).toBeVisible();
  state.error = null;
  state.available = true;
  view.rerender(<Host runId="run-a" />);
  expect(screen.getByRole("link")).toHaveAttribute("href", expect.stringContaining("run-a"));
  expect(screen.getByRole("alert")).toHaveTextContent("declined");
  expect(screen.getByText(/Validate/)).toBeInTheDocument();
  expect(screen.queryByText("skip")).toBeNull();
});
it("limits approval fetching by permission, shows step evidence and decides the selected request", async () => {
  const back = vi.fn();
  const ui = (key: string) => (
    <QueryClientProvider key={key} client={new QueryClient()}>
      <MilestoneNativeResults runId="run-a" back={back} />
    </QueryClientProvider>
  );
  state.list.mockResolvedValue({
    items: [
      { id: "request", status: "pending" },
      { id: "old", status: "approved" },
    ],
  });
  state.canDecide = false;
  const view = render(ui("reader"));
  expect(state.list).not.toHaveBeenCalled();
  expect(screen.getByText(/"result": "sample"/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "result.txt" }));
  expect(state.download).toHaveBeenCalledWith("run-a", { id: "file", filename: "result.txt" });
  expect(screen.getByText(/Validate/)).toBeInTheDocument();
  state.canDecide = true;
  view.rerender(ui("approver"));
  fireEvent.click(await screen.findByRole("button", { name: "Approve sample" }));
  expect(state.list).toHaveBeenCalledWith("run-a");
  expect(state.decide).toHaveBeenCalledWith({
    id: "request",
    approved: true,
    final: true,
    choice: "ok",
    note: "reviewed",
  });
  expect(screen.getByText("Decided sample")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /back/i }));
  expect(back).toHaveBeenCalledOnce();
});
it.each([null, new Error("Run unavailable")])(
  "keeps the return to the milestone available while results are unavailable: %s",
  (error) => {
    state.available = false;
    state.error = error;
    state.canDecide = false;
    const back = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MilestoneNativeResults runId="run-a" back={back} />
      </QueryClientProvider>,
    );
    if (error) expect(screen.getByRole("alert")).toHaveTextContent(error.message);
    else expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Back to milestone deliverables" }));
    expect(back).toHaveBeenCalledOnce();
  },
);
it("shows start errors, preserves unnamed output references and reports empty or failed approvals", async () => {
  state.emptyRunList = true;
  state.startError = new Error("start unavailable");
  state.fallbackLabels = true;
  function Workflow() {
    const binding = useMilestoneWorkflow("launch", "production");
    return (
      <MilestoneNativeWorkflow
        binding={binding}
        canStart
        runId="run-a"
        selectRun={vi.fn()}
        buildSigned
      />
    );
  }
  const view = render(<Workflow />);
  expect(screen.getByRole("option", { name: /select a run/i })).toBeInTheDocument();
  expect(
    screen
      .getAllByRole("alert", { hidden: true })
      .some((p) => p.textContent?.includes("start unavailable")),
  ).toBe(true);
  expect(screen.getByText(/signed build can proceed/i)).toBeVisible();
  expect(screen.getByText(/named ·/)).toBeInTheDocument();
  view.unmount();
  const results = () => (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MilestoneNativeResults runId="run-a" back={vi.fn()} />
    </QueryClientProvider>
  );
  state.available = false;
  state.list.mockResolvedValue({ items: [] });
  const loading = render(results());
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  loading.unmount();
  state.available = true;
  const empty = render(results());
  expect(await screen.findByText(/no approval/i)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "file" }));
  expect(state.download).toHaveBeenCalledWith("run-a", { id: "file", filename: null });
  expect(screen.getByText("named")).toBeInTheDocument();
  empty.unmount();
  state.list.mockRejectedValue(new Error("approvals unavailable"));
  render(results());
  expect(await screen.findByRole("alert")).toHaveTextContent("approvals unavailable");
});
