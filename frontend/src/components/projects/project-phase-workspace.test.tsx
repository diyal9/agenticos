import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectWorkflowWorkspace } from "./project-workflow-workspace";
import type { Project } from "@/types/projects";
const data = vi.hoisted(() => ({
  fail: false,
  empty: false,
  unpublished: false,
  snapshotError: false,
  version: vi.fn(),
  read: vi.fn(),
}));
vi.mock("@/hooks/use-url-state", () => ({ useUrlState: () => useState<string | null>(null) }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => false }) }));
vi.mock("@/hooks/use-project-flow", () => ({
  useProjectFlowDetails: () => ({
    data: {
      nodes: [
        {
          id: "idea",
          key: "idea",
          required_outputs: ["concept"],
          required_inputs: [],
          deliverables: [],
        },
        {
          id: "brief",
          key: "brief",
          required_outputs: ["brief"],
          required_inputs: ["idea"],
          deliverables: [],
        },
      ],
    },
    isLoading: false,
    error: null,
  }),
  useMilestoneWorkflow: (_id: string, node: string) => ({
    query: {
      data:
        node === "idea"
          ? {
              id: "idea-flow",
              can_start: true,
              name: "Idea",
              run_ids: data.empty ? [] : ["idea-old", "idea-current"],
            }
          : null,
      isLoading: false,
      error: null,
    },
    start: { mutate: vi.fn(), isPending: false, error: null },
  }),
}));
vi.mock("@/hooks/use-workflows", () => ({
  useWorkflow: () => ({
    workflow: {
      current_version_id: data.unpublished ? null : "published-v2",
      graph: { entry_node_id: "draft-only" },
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
  useWorkflowVersion: (...args: unknown[]) => {
    data.version(...args);
    return {
      version: data.unpublished
        ? undefined
        : { version: 2, graph: { entry_node_id: "frozen-entry" } },
      isLoading: false,
      error: data.snapshotError ? new Error("Version denied") : null,
      refetch: vi.fn(),
    };
  },
}));
vi.mock("@/lib/workflows/runs-api", () => ({ getWorkflowRun: (id: string) => data.read(id) }));
vi.mock("./project-native-run-view", () => ({
  ProjectNativeRunView: ({ runId }: { runId: string }) => <div>Native graph {runId}</div>,
  ProjectWorkflowGraph: ({ graph }: { graph: { entry_node_id: string } }) => (
    <div>Published graph {graph.entry_node_id}</div>
  ),
}));
const project = { id: "project", can_use: true } as Project;
function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  vi.clearAllMocks();
  data.fail = false;
  data.empty = false;
  data.unpublished = false;
  data.snapshotError = false;
  data.read.mockImplementation(async (id: string) => {
    if (data.fail) throw new Error("Run unavailable");
    return {
      id,
      workflow_id: "idea-flow",
      status: id === "idea-current" ? "running" : "succeeded",
      created_at: id === "idea-current" ? "2026-12-10" : "2026-12-09",
    };
  });
});
it("uses actual project phases without a main binding and never substitutes another phase's run", async () => {
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByRole("button", { name: /Game idea/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Product brief/ })).toBeVisible();
  expect(await screen.findByText("Native graph idea-current")).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Game idea/ })).getByText("Running"),
  ).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Product brief/ })).getByText("Blocked"),
  ).toBeVisible();
  expect(screen.queryByText(/Set up the project workflow/)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /Product brief/ }));
  await waitFor(() => expect(screen.queryByText("Native graph idea-current")).toBeNull());
  expect(screen.getByRole("heading", { name: "Product brief" })).toBeVisible();
  expect(screen.getByText("No workflow is linked to this stage.")).toBeVisible();
});
it("keeps explicitly chosen historical runs separate from the active phase run", async () => {
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(await screen.findByText("Native graph idea-current")).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Game idea/ })).getByText("Running"),
  ).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Product brief/ })).getByText("Blocked"),
  ).toBeVisible();
  await userEvent.selectOptions(screen.getByRole("combobox"), "idea-old");
  expect(screen.getByText("Native graph idea-old")).toBeVisible();
  expect(screen.queryByText("Native graph idea-current")).toBeNull();
  expect(screen.getByText("History")).toBeVisible();
});
it("offers the authorized milestone action even without a global workflow role", async () => {
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(await screen.findByText("Native graph idea-current")).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Game idea/ })).getByText("Running"),
  ).toBeVisible();
  expect(
    within(screen.getByRole("button", { name: /Product brief/ })).getByText("Blocked"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Start workflow" })).toBeVisible();
});
it("distinguishes an unstarted linked stage from a missing workflow binding", () => {
  data.empty = true;
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByText("This stage has no runs yet.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Project stages" })).toBeVisible();
  expect(screen.queryByText("No workflow is linked to this stage.")).toBeNull();
});

it("previews the real published snapshot before the first run, never the draft", () => {
  data.empty = true;
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByText("Published graph frozen-entry")).toBeVisible();
  expect(screen.queryByText(/draft-only/)).toBeNull();
  expect(data.version).toHaveBeenCalledWith("idea-flow", "published-v2");
  expect(screen.getByText("Published version 2")).toBeVisible();
  const graph = screen.getByText("Published graph frozen-entry");
  const stages = screen.getByRole("complementary", { name: "Project stages" });
  expect(graph.compareDocumentPosition(stages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
it("does not invent a graph for an unpublished stage or conceal a version error", () => {
  data.empty = true;
  data.unpublished = true;
  const view = render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByText("This stage workflow has no published version.")).toBeVisible();
  expect(screen.queryByText(/Published graph/)).toBeNull();
  view.unmount();
  data.unpublished = false;
  data.snapshotError = true;
  render(<ProjectWorkflowWorkspace project={project} />, { wrapper });
  expect(screen.getByText("Version denied")).toBeVisible();
  expect(screen.queryByText(/Published graph/)).toBeNull();
});
