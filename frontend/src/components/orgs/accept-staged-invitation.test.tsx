import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as renderBare, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useOrgStore } from "@/stores/org-store";

import { AcceptStagedInvitation } from "./accept-staged-invitation";

const push = vi.fn();
const searchParams = { value: new URLSearchParams() };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/invitations/pending",
  useSearchParams: () => searchParams.value,
}));

const acceptStaged = vi.fn();
const preview = vi.fn();
vi.mock("@/lib/invitation-staging", () => ({
  acceptStagedInvitation: (flow: string | null) => acceptStaged(flow),
  previewStagedInvitation: (flow: string) => preview(flow),
}));

/** The card refetches the organization list after an accept, so it needs a client. */
function render(ui: ReactElement) {
  return renderBare(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
}

afterEach(() => {
  useOrgStore.setState({ activeOrgId: null });
  vi.clearAllMocks();
  acceptStaged.mockReset();
  preview.mockReset();
  vi.useRealTimers();
  searchParams.value = new URLSearchParams();
});

describe("closing a staged invitation after sign-in", () => {
  it("joins on arrival, because the visitor signed in or up to accept it", async () => {
    const accepted = vi.fn();
    searchParams.value = new URLSearchParams({ flow: "0123456789abcdef0123456789abcdef" });
    acceptStaged.mockResolvedValue("org-acme");
    preview.mockResolvedValue({
      organization_name: "Acme",
      role: "member",
      email: null,
    });
    render(<AcceptStagedInvitation presentation="inline" onAccepted={accepted} />);
    expect(document.querySelector(".min-h-screen")).not.toBeInTheDocument();

    await waitFor(() => expect(accepted).toHaveBeenCalledWith("org-acme"));
    expect(acceptStaged).toHaveBeenCalledTimes(1);
    expect(useOrgStore.getState().activeOrgId).toBe("org-acme");
    expect(push).not.toHaveBeenCalled();
    expect(await screen.findByRole("region", { name: "Team invitation" })).toHaveTextContent(
      "Join Acme",
    );
  });

  it("keeps an inline refusal visible with a retry and no redundant onboarding link", async () => {
    acceptStaged.mockRejectedValueOnce(new Error("Expired")).mockResolvedValueOnce("org-retried");
    render(<AcceptStagedInvitation presentation="inline" />);
    expect(await screen.findByText(/failed/i)).toBeVisible();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    screen.getByRole("button", { name: "Try again" }).click();
    await waitFor(() => expect(useOrgStore.getState().activeOrgId).toBe("org-retried"));
    expect(push).toHaveBeenCalledWith("/onboarding?welcome=1&entry=joined");
  });

  it("redeems the cookie of the flow the landing names and sends them to their organizations", async () => {
    // Two invitations staged side by side hold two cookies; the landing's `flow` is
    // what says which of them this tab is closing.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    searchParams.value = new URLSearchParams({ flow: "0123456789abcdef0123456789abcdef" });
    acceptStaged.mockResolvedValue("org-acme");
    preview.mockResolvedValue({ organization_name: "Acme", role: "member", email: null });

    render(<AcceptStagedInvitation />);

    await waitFor(() =>
      expect(acceptStaged).toHaveBeenCalledWith("0123456789abcdef0123456789abcdef"),
    );
    await screen.findByText(/joined/i);
    expect(useOrgStore.getState().activeOrgId).toBe("org-acme");

    vi.advanceTimersByTime(2000);
    expect(push).toHaveBeenCalledWith("/onboarding?welcome=1&entry=joined");
  });

  it("holds a project invitation until the invitee confirms its name and grant", async () => {
    searchParams.value = new URLSearchParams({ flow: "0123456789abcdef0123456789abcdef" });
    preview.mockResolvedValue({
      organization_name: "Acme",
      role: "member",
      email: null,
      project_id: "project-mars",
      project_name: "Mars",
      grant: "use",
    });
    acceptStaged.mockResolvedValue({ organization_id: "org-acme", project_id: "project-mars" });

    render(<AcceptStagedInvitation />);
    expect(await screen.findByText("Project: Mars · Can use")).toBeVisible();
    expect(acceptStaged).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Not now" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));
    await waitFor(() => expect(acceptStaged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/projects/project-mars"));
  });

  it("lets the invitee leave a project invitation without accepting it", async () => {
    searchParams.value = new URLSearchParams({ flow: "0123456789abcdef0123456789abcdef" });
    preview.mockResolvedValue({
      organization_name: "Acme",
      role: "member",
      email: null,
      project_id: "project-mars",
      project_name: "Mars",
      grant: "read",
    });
    render(<AcceptStagedInvitation />);
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(push).toHaveBeenCalledWith("/projects");
    expect(acceptStaged).not.toHaveBeenCalled();
  });

  it("does not redeem an invitation when its preview cannot be checked", async () => {
    searchParams.value = new URLSearchParams({ flow: "0123456789abcdef0123456789abcdef" });
    preview.mockResolvedValue(null);
    render(<AcceptStagedInvitation />);
    expect(await screen.findByText(/Invitation details could not be loaded/)).toBeVisible();
    preview.mockResolvedValue({
      organization_name: "Mars",
      role: "member",
      project_id: "mars",
      grant: "read",
    });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Accept invitation" })).toBeVisible();
    expect(acceptStaged).not.toHaveBeenCalled();
  });

  it("says a refused or expired invitation was refused", async () => {
    // A lapsed handle or a page opened without one comes back as a refusal from the
    // accept call, the same as any other.
    acceptStaged.mockRejectedValue(new Error("no pending invitation"));

    render(<AcceptStagedInvitation />);

    await screen.findByText(/failed/i);
  });
});
