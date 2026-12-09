import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProjectResources } from "./project-resources";
import type { ProjectResources as Resources, ResourceCandidate } from "@/lib/project-resources-api";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import type { WorkflowRead } from "@/lib/workflows/types";
import type { Project } from "@/types/projects";

const access = vi.hoisted(() => ({ allowed: true, requested: vi.fn() }));
const state = vi.hoisted(() => ({
  data: {
    items: [
      {
        kind: "workflow",
        resource_id: "w1",
        name: "Main flow",
        description: null,
        is_entrypoint: true,
      },
    ],
    total: 1,
  } as Resources,
  isLoading: false,
  error: null as Error | null,
  add: { mutate: vi.fn(), error: null, isPending: false },
  remove: { mutate: vi.fn(), error: null, isPending: false },
  entrypoint: { mutate: vi.fn(), error: null, isPending: false },
}));
const workflowCatalog = vi.hoisted(() => ({
  workflows: [] as WorkflowRead[],
  error: null as Error | null,
  refetch: vi.fn(),
}));
const catalogLinks = vi.hoisted(() => ({
  data: { bindings: [] as WorkflowProjectBinding[] },
  error: null as Error | null,
  refetch: vi.fn(),
}));
vi.mock("@/hooks/use-workflows", () => ({
  useWorkflows: () => workflowCatalog,
  useWorkflowLaunchCatalog: () => catalogLinks,
}));
vi.mock("@/hooks/use-project-resources", () => ({
  useProjectResources: () => state,
  useProjectResourceCandidates: (kind: string, enabled: boolean) => {
    access.requested(kind, enabled);
    return candidates;
  },
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => access.allowed }),
}));
const candidates = vi.hoisted(() => ({
  data: [
    { id: "w1", name: "Main flow" },
    { id: "w2", name: "Another flow" },
  ] as ResourceCandidate[] | undefined,
  isLoading: false,
  error: null as Error | null,
}));
beforeEach(() => {
  vi.clearAllMocks();
  workflowCatalog.workflows = [];
  workflowCatalog.error = null;
  catalogLinks.data.bindings = [];
  catalogLinks.error = null;
  access.allowed = true;
  state.isLoading = false;
  state.error = null;
  candidates.error = null;
  candidates.isLoading = false;
  candidates.data = [
    { id: "w1", name: "Main flow" },
    { id: "w2", name: "Another flow" },
  ];
  state.data = {
    items: [
      {
        kind: "workflow",
        resource_id: "w1",
        name: "Main flow",
        description: null,
        is_entrypoint: true,
      },
    ],
    total: 1,
  };
});
const flow = {
  id: "w1",
  status: "published",
  current_version_id: "v1",
  live_trigger: "trigger.manual",
  tags: ["project-continuation"],
  last_run: { id: "test", mode: "test", status: "succeeded" },
} as WorkflowRead;
const project = { id: "p", can_use: true, can_edit: true } as Project;
it("uses this project's authorized pending run and result, even when the workflow last ran a test", () => {
  workflowCatalog.workflows = [flow];
  const result = {
    id: "r1",
    mode: "real" as const,
    status: "succeeded" as const,
    created_at: null,
  };
  const active = { ...result, id: "pending", status: "waiting_for_user" as const };
  const binding = {
    workflow_id: "w1",
    project_id: "p",
    project_name: "Project",
    is_entrypoint: false,
    can_start: true,
    active_run: active,
    latest_result: result,
    unscoped_active_run: null,
    unscoped_result: null,
  };
  catalogLinks.data.bindings = [
    { ...binding, project_id: "other", active_run: { ...active, id: "other-pending" } },
    binding,
  ];
  const view = render(<ProjectResources project={project} />);
  expect(screen.getByRole("link", { name: "Open in this project" })).toHaveAttribute(
    "href",
    "/projects/p?tab=workflow",
  );
  expect(screen.getByRole("link", { name: "View this run" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs/pending",
  );
  expect(screen.getByRole("link", { name: "View result" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs/r1?tab=output",
  );
  view.rerender(<ProjectResources project={{ ...project, can_use: false }} />);
  expect(screen.queryByRole("link", { name: "Open in this project" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View this run" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs/pending",
  );
  catalogLinks.data.bindings = [
    { ...binding, active_run: null, latest_result: null, unscoped_result: result },
  ];
  view.rerender(<ProjectResources project={project} />);
  expect(screen.queryByRole("link", { name: "View this run" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Start run" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs?start=published&project=p",
  );
  expect(screen.getByRole("link", { name: "Workflow history result" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs/r1?tab=output",
  );
  workflowCatalog.workflows = [{ ...flow, tags: ["main-entry"] }];
  catalogLinks.data.bindings = [
    { ...binding, is_entrypoint: true, active_run: null, latest_result: null },
  ];
  view.rerender(<ProjectResources project={project} />);
  expect(screen.getByRole("link", { name: "Start run" })).toHaveAttribute(
    "href",
    "/workflows/w1/runs?start=published&project=p",
  );
  workflowCatalog.workflows = [{ ...flow, live_trigger: "trigger.chat" }];
  view.rerender(<ProjectResources project={project} />);
  expect(screen.queryByRole("link", { name: "View this run" })).toBeNull();
  workflowCatalog.workflows = [flow];
  catalogLinks.data.bindings = [binding];
  catalogLinks.error = new Error("Could not verify project runs");
  view.rerender(<ProjectResources project={project} />);
  expect(screen.getByText("Could not verify project runs")).toBeVisible();
  expect(screen.queryByRole("link", { name: "View this run" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Workflow history result" })).toBeNull();
});
it("retries the failed workflow lookup before checking project activity again", async () => {
  workflowCatalog.error = new Error("Workflow list unavailable");
  const view = render(<ProjectResources project={project} />);
  await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
  expect(workflowCatalog.refetch).toHaveBeenCalledOnce();
  expect(catalogLinks.refetch).not.toHaveBeenCalled();
  workflowCatalog.error = null;
  workflowCatalog.workflows = [flow];
  catalogLinks.error = new Error("Project activity unavailable");
  view.rerender(<ProjectResources project={project} />);
  await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
  expect(catalogLinks.refetch).toHaveBeenCalledOnce();
  expect(workflowCatalog.refetch).toHaveBeenCalledOnce();
});
it("uses the existing workflow route and lets editors remove only its link", async () => {
  render(<ProjectResources project={project} />);
  expect(screen.getByRole("link", { name: "Main flow" })).toHaveAttribute("href", "/workflows/w1");
  await userEvent.click(screen.getByRole("button", { name: "Clear main workflow" }));
  expect(state.entrypoint.mutate).toHaveBeenCalledWith(null);
  await userEvent.click(screen.getByRole("button", { name: "Remove Main flow from project" }));
  expect(state.remove.mutate).toHaveBeenCalledWith(state.data.items[0]);
});
it("does not offer writes to a read-only project viewer", () => {
  render(<ProjectResources project={{ ...project, can_edit: false }} />);
  expect(screen.queryByRole("button", { name: "Add existing resources" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Remove Main/ })).not.toBeInTheDocument();
});
it("submits selected existing resources as links without creating copies", async () => {
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  const checkbox = screen.getByRole("checkbox", { name: "Another flow" });
  await userEvent.click(checkbox);
  await userEvent.click(screen.getByRole("button", { name: "Add selected (1)" }));
  expect(state.add.mutate).toHaveBeenCalledWith(
    [{ kind: "agent", resource_id: "w2" }],
    expect.objectContaining({ onSuccess: expect.any(Function) }),
  );
});

it("shows loading, empty results and explicit failures", () => {
  state.isLoading = true;
  const { rerender } = render(<ProjectResources project={project} />);
  state.isLoading = false;
  state.data = { items: [], total: 0 };
  rerender(<ProjectResources project={project} />);
  expect(screen.getByText("No linked resources")).toBeVisible();
  state.error = new Error("Unavailable");
  rerender(<ProjectResources project={project} />);
  expect(screen.getByRole("alert")).toBeVisible();
});
it("marks a workflow as main and searches the linked list", async () => {
  state.data.items.forEach((item) => {
    item.is_entrypoint = false;
  });
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Set as main workflow" }));
  expect(state.entrypoint.mutate).toHaveBeenCalledWith("w1");
  await userEvent.type(screen.getByPlaceholderText("Search resources"), "research");
  expect(screen.getByPlaceholderText("Search resources")).toHaveValue("research");
});
it("switches resource type, preserves existing links and can cancel or dismiss", async () => {
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  await userEvent.click(screen.getByRole("combobox"));
  await userEvent.click(screen.getByRole("option", { name: "Workflow" }));
  expect(screen.getByRole("checkbox", { name: "Main flow" })).toBeDisabled();
  const another = screen.getByRole("checkbox", { name: "Another flow" });
  await userEvent.click(another);
  await userEvent.click(another);
  expect(screen.getByRole("button", { name: "Add selected (0)" })).toBeDisabled();
  await userEvent.type(
    within(screen.getByRole("dialog")).getByPlaceholderText("Search resources"),
    "nothing",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
it("renders candidate loading and errors inside the dialog", async () => {
  candidates.isLoading = true;
  const { rerender } = render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  candidates.isLoading = false;
  candidates.error = new Error("Unavailable");
  rerender(<ProjectResources project={project} />);
  expect(screen.getByRole("alert")).toBeVisible();
});

it("shows authorized agent avatars and descriptions without using a name as an avatar seed", () => {
  state.data = {
    items: [
      {
        kind: "agent",
        resource_id: "a",
        name: "Research",
        description: "Market evidence",
        is_entrypoint: false,
        slug: "stable-research",
        has_avatar: false,
        avatar_color: 2,
      },
    ],
    total: 1,
  };
  const { container } = render(<ProjectResources project={project} />);
  expect(container.querySelector('[data-agent-avatar="a"]')).toBeInTheDocument();
  expect(screen.getByText("Market evidence")).toBeVisible();
});
it("uses one resource selector layout and preserves selection while searching descriptions", async () => {
  candidates.data = [
    { id: "a", name: "Research", description: "Quarterly evidence", slug: "research" },
  ];
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  const dialog = screen.getByRole("dialog");
  await userEvent.click(screen.getByRole("checkbox", { name: "Research" }));
  expect(within(dialog).queryByRole("button", { name: "Full screen" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Research" })).toBeChecked();
  await userEvent.type(within(dialog).getByPlaceholderText("Search resources"), "Quarterly");
  expect(screen.getByText("Quarterly evidence")).toBeVisible();
  expect(screen.getByRole("checkbox", { name: "Research" })).toBeChecked();
  await userEvent.type(within(dialog).getByPlaceholderText("Search resources"), " absent");
  expect(screen.getByText("No matching resources.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Add selected (1)" })).toBeEnabled();
});

it("does not load an unauthorized catalog or enable linking while candidate data is absent", async () => {
  access.allowed = false;
  candidates.data = undefined;
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  expect(access.requested).toHaveBeenLastCalledWith("agent", false);
  expect(screen.getByText("No matching resources.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Add selected (0)" })).toBeDisabled();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("keeps long picker descriptions to two visual lines without losing their accessible text", async () => {
  const description = "Evidence and assumptions for the quarterly research project. "
    .repeat(12)
    .trim();
  candidates.data = [{ id: "long-description", name: "Research", description, slug: "research" }];
  render(<ProjectResources project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Add existing resources" }));
  const checkbox = screen.getByRole("checkbox", { name: "Research" });
  expect(checkbox).toHaveAccessibleDescription(description);
  const text = screen.getByText(description);
  expect(text).toHaveAttribute("title", description);
  // Tailwind line-clamp requires display:-webkit-box; block cancels it on phones.
  expect(text).toHaveClass("line-clamp-2");
  expect(text).not.toHaveClass("block");
});

it("clears a search that matched nothing", async () => {
  state.data = { items: [], total: 0 };
  render(<ProjectResources project={project} />);
  const search = screen.getByPlaceholderText("Search resources");
  await userEvent.type(search, "nothing");
  await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(search).toHaveValue("");
});
