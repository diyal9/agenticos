import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import type { Project } from "@/types/projects";
import { ProjectResourceReadiness } from "./project-resource-readiness";

const state = vi.hoisted(() => ({
  row: {
    user_id: "owner",
    project: { can_view: true, can_use: true },
    default_agent: {
      resource_id: "agent-1" as string | null,
      can_view: false,
      can_use: false,
      status: "missing_resource_view",
    },
    entrypoint_workflow: null,
  },
  error: null as Error | null,
  loading: false,
  noRows: false,
  membersError: null as Error | null,
  activeOrg: "org-1" as string | null,
  workflow: null as {
    resource_id: string;
    status: string;
    can_use: boolean;
    can_view: boolean;
  } | null,
  refetch: vi.fn(),
}));

vi.mock("@/hooks", () => ({
  useAuth: () => ({ user: { id: "owner" } }),
  useOrganizations: () => ({ activeOrg: state.activeOrg ? { id: state.activeOrg } : null }),
  useMembers: () => ({
    members: [
      { user_id: "other", email: "another@example.org", full_name: null },
      { user_id: "colleague", email: "colleague@example.com", full_name: "Colleague" },
    ],
    error: state.membersError,
  }),
}));
vi.mock("@/hooks/use-project-resources", () => ({
  useProjectResourceReadiness: () => ({
    data: { items: state.noRows ? [] : [{ ...state.row, entrypoint_workflow: state.workflow }] },
    error: state.error,
    isLoading: state.loading,
    refetch: state.refetch,
  }),
}));

const project = { id: "project-1", can_edit: true } as Project;

beforeEach(() => {
  state.row.project.can_use = true;
  state.row.default_agent.resource_id = "agent-1";
  state.row.default_agent.status = "missing_resource_view";
  state.error = null;
  state.loading = false;
  state.noRows = false;
  state.membersError = null;
  state.activeOrg = "org-1";
  state.workflow = null;
  vi.clearAllMocks();
});

it("shows missing agent access and a path to its sharing controls", () => {
  render(<ProjectResourceReadiness project={project} />);
  expect(screen.getByText(/Resource view access needed/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open resource" })).toHaveAttribute(
    "href",
    "/agents/agent-1",
  );
});

it("does not reveal a hidden resource ID and separates project access", () => {
  state.row.project.can_use = false;
  state.row.default_agent.resource_id = null;
  state.row.default_agent.status = "unavailable";
  render(<ProjectResourceReadiness project={project} />);
  expect(screen.getByText(/cannot use this project/)).toBeInTheDocument();
  expect(screen.getByText(/Resource unavailable or hidden/)).toBeInTheDocument();
  expect(
    screen.getByText(/Check whether this resource is published and enabled/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/grant access/)).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open resource" })).not.toBeInTheDocument();
});

it("directs a stopped visible resource to publication or enablement checks", () => {
  state.row.default_agent.status = "unavailable";
  render(<ProjectResourceReadiness project={project} />);
  expect(
    screen.getByText(/Check whether this resource is published and enabled/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/grant access/)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Open resource" })).toHaveAttribute(
    "href",
    "/agents/agent-1",
  );
});

it("offers retry on a readiness failure", async () => {
  state.error = new Error("offline");
  render(<ProjectResourceReadiness project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
it("checks another member, refreshes, and switches back to the current user", async () => {
  state.row.project.can_use = false;
  render(<ProjectResourceReadiness project={project} />);
  const pick = async (name: string) => {
    await userEvent.click(screen.getByRole("combobox"));
    await userEvent.click(screen.getByRole("option", { name }));
  };
  await pick("Colleague");
  expect(screen.getByRole("status")).toHaveTextContent("Colleague");
  await pick("another@example.org");
  expect(screen.getByRole("status")).toHaveTextContent("another@example.org");
  await userEvent.click(screen.getByRole("button", { name: /check again/i }));
  expect(state.refetch).toHaveBeenCalledOnce();
  await pick("My access");
  expect(screen.getByRole("status")).toHaveTextContent("My access");
});
it("checks access as a viewer and exposes a workflow repair link only when it is needed", () => {
  state.activeOrg = null;
  state.loading = true;
  const ui = (can_edit: boolean) => <ProjectResourceReadiness project={{ ...project, can_edit }} />;
  const view = render(ui(false));
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByRole("combobox")).toBeNull();
  state.loading = false;
  state.noRows = true;
  view.rerender(ui(false));
  expect(screen.getByRole("alert")).toBeVisible();
  state.noRows = false;
  state.workflow = {
    resource_id: "wf-1",
    status: "missing_resource_use",
    can_use: false,
    can_view: true,
  };
  state.row.default_agent.status = "ready";
  state.membersError = new Error("offline");
  view.rerender(ui(true));
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.getByRole("link", { name: "Open resource" })).toHaveAttribute(
    "href",
    "/workflows/wf-1",
  );
  state.workflow.status = "missing_project_use";
  view.rerender(ui(false));
  expect(screen.queryByRole("link")).toBeNull();
});
