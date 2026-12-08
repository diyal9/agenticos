import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { qk } from "@/lib/query-keys";
import { RunHandoff } from "./run-handoff";
import { getWorkflowRunGraph, listWorkflowRunNodes } from "@/lib/workflows/runs-api";
vi.mock("@/lib/workflows/runs-api", () => ({
  getWorkflowRunGraph: vi.fn(),
  listWorkflowRunNodes: vi.fn(),
}));

it("loads a live run and shows who handles each kind of open step", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ids = ["approval", "attention", "question", "auto", "idle", "orphan"];
  vi.mocked(getWorkflowRunGraph).mockResolvedValue({
    nodes: ids.slice(0, -1).map((id) => ({ id, definition_id: id })),
  } as Awaited<ReturnType<typeof getWorkflowRunGraph>>);
  vi.mocked(listWorkflowRunNodes).mockResolvedValue({
    items: ids.map((id, i) => ({
      id,
      node_instance_id: id,
      status: ["waiting", "needs_attention", "waiting", "running", "waiting", "running"][i],
      ...(i === 0 ? { approval: { status: "pending" } } : {}),
      ...(i === 2 ? { waiting_reason: "user_input" } : {}),
    })),
  } as Awaited<ReturnType<typeof listWorkflowRunNodes>>);
  render(
    <QueryClientProvider client={client}>
      <RunHandoff runId="live" status="running" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Next · Assigned approver")).toBeVisible();
  for (const name of ["Workflow operator", "Requested participant", "Workflow engine"]) {
    expect(screen.getByText("Next · " + name)).toBeVisible();
  }
  expect(screen.getByText("Current step · idle")).toBeVisible();
  expect(screen.queryByText("Current step · orphan")).toBeNull();
});

it("shows the live step and its pending approvers, and clears them after completion", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.workflows.runGraph("one"), {
    nodes: [
      { id: "done", label: "Validate build" },
      { id: "review", label: "Choose the release" },
    ],
  });
  client.setQueryData(qk.workflows.runNodes("one"), {
    items: [
      { id: "1", node_instance_id: "done", status: "succeeded" },
      {
        id: "2",
        node_instance_id: "review",
        status: "waiting",
        approval: { status: "pending", pending_assignees: ["Release producer"] },
      },
    ],
  });
  const view = render(<RunHandoff runId="one" status="waiting_approval" />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(screen.getByText("Current step · Choose the release")).toBeVisible();
  expect(screen.getByText("Next · Release producer")).toBeVisible();
  expect(screen.queryByText(/Validate build/)).toBeNull();
  view.rerender(<RunHandoff runId="one" status="waiting_approval" projectRun />);
  expect(
    screen.getByText("This run is waiting for Release producer to decide on “Choose the release”."),
  ).toBeVisible();
  view.rerender(<RunHandoff runId="one" status="succeeded" />);
  expect(screen.queryByText(/Release producer/)).toBeNull();
});
