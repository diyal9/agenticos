import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api-client";
import type { TeamWorkflowTemplate } from "@/lib/workflows/team-templates-api";
import type { WorkflowImported, WorkflowRead } from "@/lib/workflows/types";
import { TeamWorkflowTemplates } from "./team-workflow-templates";
import { SaveTeamWorkflowTemplateDialog } from "./save-team-workflow-template-dialog";

const permissions = vi.hoisted(() => ({ create: true }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => permissions.create }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  permissions.create = true;
});

const workflow: WorkflowRead = {
  id: "source",
  slug: "source",
  name: "Source",
  description: "Team process",
  status: "published",
  visibility: "org",
  owner_user_id: "owner",
  current_version_id: "published-1",
  live_trigger: "trigger.manual",
  live_triggers: ["trigger.manual"],
  tags: [],
  trigger_active: null,
  draft_revision: 1,
  entry_node: "trigger.manual",
  step_count: 2,
  last_run: null,
  created_at: null,
  updated_at: null,
};
const template: TeamWorkflowTemplate = {
  id: "template-1",
  name: "Starter",
  description: "An independent starting point",
  source_workflow_id: "source",
  current_version: 2,
  archived: false,
  can_edit: true,
  versions: [2, 1].map((version) => ({
    version,
    source_version_id: `published-${version}`,
    note: null,
    created_at: null,
  })),
};
const imported: WorkflowImported = {
  workflow: { ...workflow, id: "new-draft", status: "draft", current_version_id: null },
  unresolved: [{ node_id: "node", step: "Send report", field: "auth.secret_id", kind: "secret" }],
};

function mount(content: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{content}</QueryClientProvider>);
  return client;
}

it("uses the selected immutable version and shows missing bindings before opening its draft", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue({ items: [template], total: 1 });
  const post = vi.spyOn(apiClient, "post").mockResolvedValue(imported);
  const onCreated = vi.fn();
  mount(<TeamWorkflowTemplates onCreated={onCreated} />);
  await screen.findByRole("heading", { name: "Starter" });
  fireEvent.change(screen.getByRole("combobox", { name: "Version" }), { target: { value: "1" } });
  fireEvent.change(screen.getByRole("textbox", { name: "New workflow name" }), {
    target: { value: " Project draft " },
  });
  await userEvent.click(screen.getByRole("button", { name: "Create independent draft" }));
  await screen.findByText("auth.secret_id");
  expect(post).toHaveBeenCalledWith("/workflow-templates/template-1/instantiate", {
    version: 1,
    name: "Project draft",
  });
  expect(onCreated).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Open draft" }));
  expect(onCreated).toHaveBeenCalledWith(imported);
});

it("hides creation and maintenance actions from a viewer", async () => {
  permissions.create = false;
  vi.spyOn(apiClient, "get").mockResolvedValue({
    items: [{ ...template, can_edit: false }],
    total: 1,
  });
  mount(<TeamWorkflowTemplates onCreated={vi.fn()} />);
  await screen.findByRole("heading", { name: "Starter" });
  expect(
    screen.queryByRole("button", { name: "Create independent draft" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /next version/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Archive template" })).not.toBeInTheDocument();
});

it("updates from the current publication, archives, and restores explicitly", async () => {
  const get = vi.spyOn(apiClient, "get").mockResolvedValue({ items: [template], total: 1 });
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({ ...template, current_version: 3 });
  const patch = vi.spyOn(apiClient, "patch").mockImplementation(async (_url, body) => {
    const archived = (body as { archived: boolean }).archived;
    const result = { ...template, archived };
    get.mockResolvedValue({ items: [result], total: 1 });
    return result;
  });
  mount(<TeamWorkflowTemplates onCreated={vi.fn()} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Save latest publication as next version" }),
  );
  expect(post).toHaveBeenCalledWith("/workflow-templates/template-1/versions", {
    expected_version: 2,
  });
  await userEvent.click(screen.getByRole("button", { name: "Archive template" }));
  await screen.findByRole("button", { name: "Restore template" });
  expect(
    screen.queryByRole("button", { name: "Create independent draft" }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: "Show archived templates" }));
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith("/workflow-templates", {
      params: { include_archived: "true" },
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Restore template" }));
  await screen.findByRole("button", { name: "Archive template" });
  expect(patch).toHaveBeenLastCalledWith("/workflow-templates/template-1", { archived: false });
});

it("keeps failed creation recoverable and then displays a ready independent draft", async () => {
  vi.spyOn(apiClient, "get").mockResolvedValue({ items: [template], total: 1 });
  vi.spyOn(apiClient, "post")
    .mockRejectedValueOnce(new Error("Try again"))
    .mockResolvedValueOnce({ ...imported, unresolved: [] });
  mount(<TeamWorkflowTemplates onCreated={vi.fn()} />);
  await userEvent.click(await screen.findByRole("button", { name: "Create independent draft" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  await userEvent.click(screen.getByRole("button", { name: "Create independent draft" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Independent draft created");
});

it("shows loading, distinguishes a failed list from empty, and retries", async () => {
  const get = vi
    .spyOn(apiClient, "get")
    .mockRejectedValueOnce(new Error("List unavailable"))
    .mockResolvedValueOnce({ items: [], total: 0 });
  mount(<TeamWorkflowTemplates onCreated={vi.fn()} />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading templates");
  expect(await screen.findByRole("alert")).toHaveTextContent("List unavailable");
  expect(screen.queryByText(/No team templates yet/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText(/No team templates yet/);
  expect(get).toHaveBeenCalledTimes(2);
});

it("saves published sources with editable names and retains the form after a failure", async () => {
  const post = vi
    .spyOn(apiClient, "post")
    .mockRejectedValueOnce(new Error("Publish first"))
    .mockResolvedValueOnce(template);
  const onOpenChange = vi.fn();
  mount(<SaveTeamWorkflowTemplateDialog workflow={workflow} onOpenChange={onOpenChange} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Template name" }), {
    target: { value: " Shared starter " },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
    target: { value: " Template help " },
  });
  await userEvent.click(screen.getByRole("button", { name: "Save template" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Publish first");
  expect(onOpenChange).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Save template" }));
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  expect(post).toHaveBeenLastCalledWith("/workflow-templates", {
    workflow_id: "source",
    name: "Shared starter",
    description: "Template help",
  });
});
