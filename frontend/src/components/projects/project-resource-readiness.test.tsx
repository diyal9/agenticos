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
  refetch: vi.fn(),
}));

vi.mock("@/hooks", () => ({
  useAuth: () => ({ user: { id: "owner" } }),
  useOrganizations: () => ({ activeOrg: { id: "org-1" } }),
  useMembers: () => ({
    members: [{ user_id: "colleague", email: "colleague@example.com", full_name: "Colleague" }],
    error: null,
  }),
}));
vi.mock("@/hooks/use-project-resources", () => ({
  useProjectResourceReadiness: () => ({
    data: { items: [state.row] },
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
