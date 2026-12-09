import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api-error";
import type { WorkflowGraph } from "@/lib/workflows/types";
import { Perm } from "@/types/permissions";

import WorkflowRunsPage from "./page";

const state = vi.hoisted(() => ({
  canTest: false,
  canRun: true,
  canViewCatalog: true,
  canStart: true,
  readDedicated: vi.fn(),
  dedicatedEntry: null as { id: string; can_start: boolean } | null,
  dedicatedError: null as Error | null,
  linkError: null as Error | null,
  draftGraph: null as WorkflowGraph | null,
  version: undefined as { graph: WorkflowGraph } | undefined,
  error: null as Error | null,
  admissionError: null as Error | null,
  mutate: vi.fn(),
  reset: vi.fn(),
  refetch: vi.fn(),
  inputErrorsInForm: false,
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@/components/dashboard/page-header", () => ({
  PageHeader: ({ actions }: { actions: React.ReactNode }) => <header>{actions}</header>,
}));
vi.mock("@/components/workflows/runs/run-history", () => ({ RunHistory: () => null }));
vi.mock("@/components/workflows/runs/workflow-stats", () => ({ WorkflowStats: () => null }));
vi.mock("@/hooks/use-workflows", () => ({
  useWorkflowLaunchCatalog: () => ({
    data: {
      bindings: [
        {
          workflow_id: "wf",
          project_id: "project-A",
          project_name: "Acceptance project",
          can_start: state.canStart,
        },
      ],
    },
    error: state.linkError,
    refetch: state.refetch,
  }),
}));
vi.mock("@/hooks/use-project-workflow", () => ({
  useProjectWorkflow: (projectId: string, options: { enabled: boolean; watch: boolean }) => {
    state.readDedicated(projectId, options);
    return { data: state.dedicatedEntry, error: state.dedicatedError, refetch: state.refetch };
  },
}));
vi.mock("@/hooks", () => ({
  useWorkflow: () => ({
    workflow: {
      id: "wf",
      name: "Workflow",
      current_version_id: "v1",
      status: "published",
      live_trigger: "trigger.manual",
      draft_graph: state.draftGraph,
    },
  }),
  usePermissions: () => ({
    can: (permission: string) =>
      (state.canViewCatalog && permission === Perm.workflowsView) ||
      (state.canRun && permission === Perm.workflowsRun) ||
      (state.canTest && permission === Perm.workflowsEdit),
  }),
  useWorkflowRuns: (_id: string, inForm: boolean) => {
    state.inputErrorsInForm = inForm;
    return {
      start: {
        mutate: state.mutate,
        reset: state.reset,
        error: state.admissionError,
        isPending: false,
      },
    };
  },
  useWorkflowVersion: () => ({
    version: state.version,
    error: state.error,
    isLoading: state.version === undefined && state.error === null,
    refetch: state.refetch,
  }),
}));

const GRAPH: WorkflowGraph = {
  entry_node_id: "live-entry",
  nodes: [
    {
      id: "live-entry",
      definition_id: "trigger.manual",
      definition_version: 1,
      config: {
        input_schema: {
          type: "object",
          required: ["items"],
          properties: { items: { type: "array", items: { type: "object" } } },
        },
      },
      layout: { x: 0, y: 0 },
    },
  ],
  edges: [],
  bindings: [],
  scopes: [],
};

beforeEach(() => {
  state.canTest = false;
  state.canRun = true;
  state.canViewCatalog = true;
  state.canStart = true;
  state.dedicatedEntry = null;
  state.dedicatedError = null;
  state.readDedicated.mockReset();
  state.linkError = null;
  state.draftGraph = null;
  state.version = undefined;
  state.error = null;
  state.admissionError = null;
  state.inputErrorsInForm = false;
  state.search = "";
  state.mutate.mockReset();
  state.reset.mockReset();
  state.refetch.mockReset();
});

async function mount() {
  const params = Promise.resolve({ id: "wf" });
  const view = () => (
    <Suspense>
      <WorkflowRunsPage params={params} />
    </Suspense>
  );
  let rerender: (element: React.ReactNode) => void = () => undefined;
  await act(async () => {
    ({ rerender } = render(view()));
  });
  return () => rerender(view());
}

describe("Workflow runs input contract", () => {
  it.each([undefined, "project-A"])(
    "starts from the catalog with the exact project context %s",
    async (project) => {
      state.canTest = true;
      state.canRun = !project;
      state.search = project ? "start=published&project=" + project : "start=published";
      state.version = { graph: GRAPH };
      await mount();
      const dialog = within(screen.getByRole("dialog"));
      expect(state.mutate).not.toHaveBeenCalled();
      fireEvent.change(dialog.getByLabelText("Input (JSON)"), {
        target: { value: '{"items":[]}' },
      });
      await userEvent.click(dialog.getByRole("button", { name: "Start a run" }));
      expect(state.mutate).toHaveBeenCalledWith(
        {
          workflow_id: "wf",
          mode: "real",
          input: { items: [] },
          entry_node_id: "live-entry",
          ...(project ? { project_id: project } : {}),
        },
        expect.anything(),
      );
    },
  );

  it("uses the matching dedicated entry grant for a typed project start without catalog permission", async () => {
    state.canViewCatalog = false;
    state.canRun = false;
    state.search = "start=published&project=project-A";
    state.dedicatedEntry = { id: "wf", can_start: true };
    state.version = { graph: GRAPH };
    await mount();
    expect(state.readDedicated).toHaveBeenCalledWith("project-A", { enabled: true, watch: false });
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Input (JSON)"), { target: { value: '{"items":[]}' } });
    await userEvent.click(dialog.getByRole("button", { name: "Start a run" }));
    expect(state.mutate).toHaveBeenCalledWith(
      {
        workflow_id: "wf",
        project_id: "project-A",
        mode: "real",
        input: { items: [] },
        entry_node_id: "live-entry",
      },
      expect.anything(),
    );
  });

  it.each([{ id: "different-workflow", can_start: true }, { id: "wf", can_start: false }, null])(
    "rejects missing, mismatched or non-runnable dedicated access: %j",
    async (entry) => {
      state.canViewCatalog = false;
      state.search = "start=published&project=project-A";
      state.dedicatedEntry = entry;
      state.version = { graph: GRAPH };
      await mount();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(state.mutate).not.toHaveBeenCalled();
    },
  );

  it("withholds the form when the project's current authorization cannot be verified", async () => {
    state.search = "start=published&project=project-A";
    state.canTest = true;
    state.linkError = new Error("offline");
    state.dedicatedEntry = { id: "wf", can_start: true };
    await mount();
    expect(state.readDedicated).toHaveBeenCalledWith("project-A", { enabled: false, watch: false });
    expect(screen.getByText("Project links could not be loaded.")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.refetch).toHaveBeenCalled();
    expect(state.mutate).not.toHaveBeenCalled();
  });

  it("waits for the published contract before showing an executable input form", async () => {
    const rerender = await mount();
    await userEvent.click(screen.getByRole("button", { name: "Start a run" }));
    expect(
      within(screen.getByRole("dialog")).queryByRole("button", { name: "Start a run" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Input (JSON)")).not.toBeInTheDocument();
    expect(state.mutate).not.toHaveBeenCalled();
    expect(state.inputErrorsInForm).toBe(false);

    state.version = { graph: GRAPH };
    rerender();
    const dialog = within(screen.getByRole("dialog"));
    expect(state.inputErrorsInForm).toBe(true);
    expect(dialog.getByRole("button", { name: "Expected input schema" })).toBeVisible();
    fireEvent.change(dialog.getByLabelText("Input (JSON)"), {
      target: { value: '{"items":[{"sku":"a"}]}' },
    });
    rerender();
    expect(dialog.getByLabelText("Input (JSON)")).toHaveValue('{"items":[{"sku":"a"}]}');
    await userEvent.click(dialog.getByRole("button", { name: "Start a run" }));
    expect(state.mutate).toHaveBeenCalledWith(
      {
        workflow_id: "wf",
        mode: "real",
        entry_node_id: "live-entry",
        input: { items: [{ sku: "a" }] },
      },
      expect.anything(),
    );
  });

  it("reports a failed published-contract lookup and offers a retry", async () => {
    state.error = new Error("Cannot load this published workflow");
    await mount();
    await userEvent.click(screen.getByRole("button", { name: "Start a run" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("alert")).toHaveTextContent("Cannot load this published workflow");
    expect(dialog.queryByRole("button", { name: "Start a run" })).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Retry" }));
    expect(state.refetch).toHaveBeenCalledOnce();
    expect(state.mutate).not.toHaveBeenCalled();
    expect(state.inputErrorsInForm).toBe(false);
  });

  it("shows published-run admission field errors and clears them when the input changes", async () => {
    state.version = { graph: GRAPH };
    const rerender = await mount();
    await userEvent.click(screen.getByRole("button", { name: "Start a run" }));
    const dialog = within(screen.getByRole("dialog"));
    await userEvent.click(dialog.getByRole("button", { name: "Start a run" }));
    state.admissionError = new ApiError(422, "Input rejected", {
      error: {
        code: "WORKFLOW_RUN_INPUT_INVALID",
        message: "Input rejected",
        details: { fields: [{ field: "input.items", message: "Field required" }] },
      },
    });
    rerender();
    expect(dialog.getByRole("alert")).toHaveTextContent("input.items: Field required");
    fireEvent.change(dialog.getByLabelText("Input (JSON)"), { target: { value: '{"items":[]}' } });
    expect(state.reset).toHaveBeenCalledOnce();
  });
});

it.each(["loading", "failed"])(
  "keeps draft testing available while live discovery is %s",
  async (status) => {
    state.canTest = true;
    state.draftGraph = {
      ...GRAPH,
      entry_node_id: "draft-entry",
      nodes: GRAPH.nodes.map((node) => ({
        ...node,
        id: "draft-entry",
        config: { input_schema: { type: "object", required: ["draft"] } },
      })),
    };
    if (status === "failed") state.error = new Error("Cannot load this published workflow");
    const rerender = await mount();
    await userEvent.click(screen.getByRole("button", { name: "Start a run" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Start a run" })).toBeEnabled();
    expect(state.inputErrorsInForm).toBe(true);
    fireEvent.change(dialog.getByLabelText("Input (JSON)"), {
      target: { value: '{"draft":"value"}' },
    });
    if (status === "failed") {
      expect(dialog.getByRole("alert")).toHaveTextContent("Published version");
      await userEvent.click(dialog.getByRole("button", { name: "Retry" }));
      expect(state.refetch).toHaveBeenCalledOnce();
    }
    state.error = null;
    state.version = { graph: GRAPH };
    rerender();
    expect(dialog.getByLabelText("Input (JSON)")).toHaveValue('{"draft":"value"}');
    await userEvent.click(dialog.getByRole("button", { name: "Start a run" }));
    expect(state.mutate).toHaveBeenCalledWith(
      { workflow_id: "wf", mode: "test", input: { draft: "value" }, entry_node_id: "draft-entry" },
      expect.any(Object),
    );
  },
);
