import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { OrganizationIdentity } from "./organization-identity";

const ACME = {
  id: "acme",
  name: "Acme",
  avatar_url: "/uploaded/avatar",
  updated_at: "2026-11-07T12:00:00Z",
  avatar_color: null,
};
const organization = { activeOrg: ACME as typeof ACME | null };
const avatarSources = vi.hoisted(() => vi.fn());

vi.mock("@/components/ui/avatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/avatar")>()),
  AvatarImage: ({ src }: { src?: string }) => {
    avatarSources(src);
    return null;
  },
}));
vi.mock("@/hooks", () => ({ useOrganizations: () => organization }));

beforeEach(() => {
  organization.activeOrg = ACME;
  vi.clearAllMocks();
});

it("shows the current company without an organization or project menu", () => {
  render(<OrganizationIdentity />);
  const identity = screen.getByRole("status", { name: "Acme" });
  expect(identity).toHaveTextContent("Acme");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("keeps the company accessible on the collapsed rail", () => {
  render(<OrganizationIdentity collapsed />);
  const identity = screen.getByRole("status", { name: "Acme" });
  expect(identity).toHaveAttribute("title", "Acme");
  expect(identity).not.toHaveTextContent("Acme");
});

it("updates the organization avatar without remounting navigation", () => {
  const view = render(<OrganizationIdentity />);
  expect(avatarSources).toHaveBeenCalledWith("/api/orgs/acme/avatar?v=2026-11-07T12:00:00Z");
  organization.activeOrg = { ...ACME, updated_at: "2026-11-07T13:00:00Z" };
  view.rerender(<OrganizationIdentity />);
  expect(avatarSources).toHaveBeenLastCalledWith("/api/orgs/acme/avatar?v=2026-11-07T13:00:00Z");
});

it("does not guess an organization while membership is unresolved", () => {
  organization.activeOrg = null;
  render(<OrganizationIdentity />);
  expect(screen.getByRole("status", { name: "Organization" })).not.toHaveTextContent("Acme");
});
