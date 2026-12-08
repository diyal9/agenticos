import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import { useSidebarStore } from "@/stores/sidebar-store";
import { MAC_MAIN } from "@/components/desktop/fixtures";
import type { ShellInfo } from "@/lib/desktop/shell";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/types";

import { SidebarUser } from "./sidebar-user";

const desktop = vi.hoisted(() => ({ shell: null as ShellInfo | null, change: vi.fn() }));
vi.mock("@/hooks/use-shell", () => ({ useShell: () => desktop.shell }));
vi.mock("@/hooks/use-desktop", () => ({
  useChangeServer: () => ({ mutate: desktop.change, isPending: false }),
}));
vi.mock("@/components/layout/account-preferences", () => ({
  AppearanceMenu: () => null,
  LanguageMenu: () => null,
}));
vi.mock("@/components/teams", () => ({
  OrganizationMenuItems: () => <div role="menuitem">organization selection</div>,
}));
vi.mock("@/components/teams/org-switcher", () => ({
  OrganizationMenuItems: () => <div role="menuitem">organization selection</div>,
}));
beforeEach(() => {
  desktop.shell = null;
  desktop.change.mockClear();
});

const currentUser = vi.fn<() => User | null>();

const OWNER: User = {
  id: "u-1",
  email: "owner@example.com",
  is_active: true,
  created_at: "2026-01-01T00:00:00Z",
};

vi.mock("next-intl", async () => ({
  useTranslations: (await import("@/test-utils/intl")).keyTranslations(),
}));
const orgState = { orgs: [{ id: "acme", name: "Acme" }], activeOrg: { id: "acme", name: "Acme" } };
vi.mock("@/hooks", () => ({
  useAuth: () => ({ user: currentUser(), logout: vi.fn() }),
  useOrganizations: () => orgState,
}));
vi.mock("@/stores", () => ({
  useAuthStore: <T,>(selector: (state: { avatarVersion: number }) => T): T =>
    selector({ avatarVersion: 0 }),
}));

describe("SidebarUser", () => {
  it.each([
    ["manageOrganizations", "/orgs"],
    ["profileAndSettings", "/settings/profile"],
    ["adminOverview", "/admin"],
  ] as const)("closes the mobile drawer when navigating to %s", async (name, destination) => {
    currentUser.mockReturnValue({ ...OWNER, is_app_admin: true });
    const push = vi.fn<NextRouter["push"]>().mockResolvedValue(true);
    const router: NextRouter = {
      route: "/",
      pathname: "/",
      query: {},
      asPath: "/",
      basePath: "",
      isLocaleDomain: false,
      isReady: true,
      isFallback: false,
      isPreview: false,
      push,
      replace: vi.fn(),
      reload: vi.fn(),
      back: vi.fn(),
      forward: vi.fn(),
      prefetch: vi.fn<NextRouter["prefetch"]>().mockResolvedValue(undefined),
      beforePopState: vi.fn(),
      events: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
    };
    useSidebarStore.getState().open();
    render(
      <RouterContext.Provider value={router}>
        <SidebarUser />
      </RouterContext.Provider>,
    );
    await userEvent.click(screen.getByRole("button"));
    const item = await screen.findByRole("menuitem", { name });
    expect(item).toHaveAttribute("href", destination);
    expect(useSidebarStore.getState().isOpen).toBe(true);
    await userEvent.click(item);
    expect(push.mock.calls[0]?.[0]).toBe(destination);
    expect(useSidebarStore.getState().isOpen).toBe(false);
  });

  it.each([true, false])("offers administration only for an app admin (%s)", async (admin) => {
    currentUser.mockReturnValue({ ...OWNER, is_app_admin: admin });
    render(<SidebarUser />);
    await userEvent.click(screen.getByRole("button"));
    const item = screen.queryByRole("menuitem", { name: "adminOverview" });
    if (admin) expect(item).toHaveAttribute("href", "/admin");
    else expect(item).not.toBeInTheDocument();
  });

  it("says which account is signed in without being opened", () => {
    // On a platform where the account decides what every request is allowed to
    // do, "who am I" should not cost a click.
    currentUser.mockReturnValue({ ...OWNER, full_name: "Ada Owner" });

    render(<SidebarUser />);

    const trigger = screen.getByRole("button");
    expect(trigger).toHaveTextContent("Ada Owner");
    expect(trigger).toHaveTextContent("owner@example.com");
  });

  it("falls back to the local part of the address when there is no name", () => {
    currentUser.mockReturnValue(OWNER);

    render(<SidebarUser />);

    expect(screen.getByRole("button")).toHaveTextContent("owner");
  });

  it("is a menu, and says so before it is opened", () => {
    // The only affordance a keyboard user has: focus the button, read that it
    // opens a menu, press Enter.
    currentUser.mockReturnValue(OWNER);

    render(<SidebarUser />);

    expect(screen.getByRole("button")).toHaveAttribute("aria-haspopup", "menu");
  });

  it("renders nothing while the session is still being checked", () => {
    // `AuthGuard` holds the page back until /auth/me answers, so a missing user
    // is that moment - not a signed-out visitor to offer a login button to. An
    // avatar with no account behind it would be worse than an empty corner.
    currentUser.mockReturnValue(null);

    const { container } = render(<SidebarUser />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows company identity without a switch for one organization", async () => {
    currentUser.mockReturnValue(OWNER);
    render(<SidebarUser />);

    await userEvent.click(screen.getByRole("button"));

    expect(await screen.findByRole("menu")).toBeInTheDocument();
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "organization selection" }),
    ).not.toBeInTheDocument();
  });

  it("offers organization switching for a multi-organization member", async () => {
    currentUser.mockReturnValue(OWNER);
    orgState.orgs = [
      { id: "acme", name: "Acme" },
      { id: "other", name: "Other" },
    ];
    render(<SidebarUser />);
    await userEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("menuitem", { name: "organization selection" })).toBeInTheDocument();
    orgState.orgs = [{ id: "acme", name: "Acme" }];
  });
});

it.each([false, true])(
  "shows server switching only after opening the account menu (compact: %s)",
  async (compact) => {
    desktop.shell = MAC_MAIN;
    currentUser.mockReturnValue({ ...OWNER, full_name: "Ada Owner" });
    render(<SidebarUser compact={compact} />);
    expect(screen.queryByText("change")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "change" }));
    expect(desktop.change).toHaveBeenCalledOnce();
  },
);

it("opens the setup checklist from the account menu without navigating", async () => {
  desktop.shell = MAC_MAIN;
  currentUser.mockReturnValue(OWNER);
  const open = vi.fn();
  window.addEventListener("agenticos:open-desktop-setup", open);
  try {
    render(<SidebarUser />);
    expect(screen.queryByRole("menuitem", { name: "title" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByRole("menuitem", { name: "title" }));
    expect(open).toHaveBeenCalledOnce();
    expect(desktop.change).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("agenticos:open-desktop-setup", open);
  }
});
