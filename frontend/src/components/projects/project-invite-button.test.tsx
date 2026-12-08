import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { Perm } from "@/types/permissions";
import type { Project } from "@/types/projects";
import { ProjectInviteButton } from "./project-invite-button";

const state = vi.hoisted(() => ({ permissions: new Set<string>(), organization: { id: "org-1" } }));
vi.mock("@/hooks", () => ({ useOrganizations: () => ({ activeOrg: state.organization }) }));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: (permission: string) => state.permissions.has(permission) }),
}));
vi.mock("@/components/teams/invite-member-dialog", () => ({
  InviteMemberDialog: ({ project }: { project: { name: string } }) => (
    <p>Invite form for {project.name}</p>
  ),
}));

const project = { id: "project-1", name: "Launch", can_edit: true } as Project;
beforeEach(() => state.permissions.clear());

it("shows an administrator handoff when project edit does not include invite authority", async () => {
  state.permissions.add(Perm.membersManage);
  render(<ProjectInviteButton project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Invite new member" }));
  expect(screen.getByText(/An organization administrator must invite/)).toBeInTheDocument();
  expect(screen.queryByText(/Invite form for/)).not.toBeInTheDocument();
});

it("opens the project invite form only with member and role management", async () => {
  state.permissions.add(Perm.membersManage);
  state.permissions.add(Perm.rolesManage);
  render(<ProjectInviteButton project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Invite new member" }));
  expect(screen.getByText("Invite form for Launch")).toBeInTheDocument();
});

it("does not offer invitations to a project reader", () => {
  render(<ProjectInviteButton project={{ ...project, can_edit: false }} />);
  expect(screen.queryByRole("button", { name: "Invite new member" })).not.toBeInTheDocument();
});
