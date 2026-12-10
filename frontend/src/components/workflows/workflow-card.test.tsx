import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import type { WorkflowRead } from "@/lib/workflows/types";

import { WorkflowCard } from "./workflow-card";

function workflow(overrides: Partial<WorkflowRead> = {}): WorkflowRead {
  return {
    id: "wf",
    slug: "lead-follow-up",
    name: "Lead follow-up",
    description: "Scores new leads",
    status: "published",
    visibility: "org",
    owner_user_id: null,
    current_version_id: "v1",
    live_trigger: "core.input",
    tags: [],
    trigger_active: null,
    draft_revision: 3,
    entry_node: "trigger.webhook",
    step_count: 3,
    last_run: null,
    created_at: null,
    updated_at: "2026-09-01T10:00:00Z",
    ...overrides,
  };
}

type CardProps = ComponentProps<typeof WorkflowCard>;

function card(overrides: Partial<CardProps> = {}) {
  const props: CardProps = {
    workflow: workflow(),
    canCreate: true,
    canEdit: false,
    onDuplicate: vi.fn(),
    onArchive: vi.fn(),
    onRestore: vi.fn(),
    onDelete: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(<WorkflowCard {...props} />);
  return props;
}

describe("WorkflowCard", () => {
  it("opens the definition first and keeps run history in a secondary menu", async () => {
    card();
    expect(screen.getByText("Lead follow-up")).toBeTruthy();
    expect(screen.queryByText("Webhook · 3 steps")).toBeNull();
    expect(screen.getByText("Published")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Organization" })).toBeTruthy();
    expect(screen.getByText("Scores new leads")).toBeTruthy();
    expect(screen.queryByText(/^Not run yet · edited/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open Lead follow-up" })).toHaveAttribute(
      "href",
      "/workflows/wf",
    );
    expect(screen.queryByRole("link", { name: "Runs of Lead follow-up" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    expect(screen.getByRole("menuitem", { name: "Runs of Lead follow-up" })).toHaveAttribute(
      "href",
      "/workflows/wf/runs",
    );
  });

  it("keeps runtime outcomes in run history instead of the gallery", () => {
    card({
      workflow: workflow({
        last_run: {
          id: "r1",
          status: "failed",
          mode: "real",
          created_at: new Date().toISOString(),
        },
      }),
    });
    expect(screen.queryByText("Failed")).toBeNull();
    expect(screen.queryByText("just now")).toBeNull();
    expect(screen.queryByText(/edited/)).toBeNull();
  });

  it("shows a draft without technical step counts or queued runtime status", () => {
    card({
      workflow: workflow({
        entry_node: null,
        step_count: 0,
        current_version_id: null,
        last_run: { id: "r1", status: "queued", mode: "test", created_at: null },
      }),
    });
    expect(screen.queryByText("No steps yet")).toBeNull();
    expect(screen.getByText("Draft")).toBeTruthy();
    expect(screen.queryByText("Queued")).toBeNull();
    expect(document.querySelector("[data-node-family]")).toBeNull();
  });

  it("uses a quiet product mark instead of a trigger tile", () => {
    card({ workflow: workflow({ entry_node: "trigger.webhook" }) });
    expect(document.querySelector("[data-node-family]")).toBeNull();
    expect(document.querySelector("svg.lucide-workflow")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps a draft's editor and run history links separate from duplicate and management actions", async () => {
    const user = userEvent.setup();
    const props = card({
      workflow: workflow({ status: "draft", current_version_id: null }),
      canCreate: true,
      canEdit: true,
    });
    const row = screen.getByRole("article");
    const open = within(row).getByRole("link", { name: "Open Lead follow-up" });
    expect(within(row).queryByRole("link", { name: "Runs of Lead follow-up" })).toBeNull();
    const duplicate = within(row).getByRole("button", {
      name: "Duplicate Lead follow-up",
    });
    const more = within(row).getByRole("button", { name: "More for Lead follow-up" });
    expect(within(row).getByText("Draft")).toBeVisible();
    expect(open).toHaveAttribute("href", "/workflows/wf");
    expect(duplicate.closest("a")).toBeNull();
    expect(more.closest("a")).toBeNull();
    expect(open.contains(duplicate)).toBe(false);
    expect(open.contains(more)).toBe(false);
    await user.click(duplicate);
    expect(props.onDuplicate).toHaveBeenCalledOnce();
    expect(props.onArchive).not.toHaveBeenCalled();
    await user.click(more);
    expect(screen.getByRole("menuitem", { name: "Runs of Lead follow-up" })).toHaveAttribute(
      "href",
      "/workflows/wf/runs",
    );
    expect(screen.getByRole("menuitem", { name: "Archive" })).toBeVisible();
    expect(props.onDuplicate).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(props.onArchive).toHaveBeenCalledOnce();
    expect(props.onDuplicate).toHaveBeenCalledOnce();
  });
  it("duplicates on request", async () => {
    const props = card();
    const copy = screen.getByRole("button", { name: /Duplicate/ });
    expect(copy).toHaveTextContent("Copy to draft");
    await userEvent.click(copy);
    expect(props.onDuplicate).toHaveBeenCalled();
  });

  it("shows an unpublished private draft without a way to copy it", () => {
    card({
      workflow: workflow({
        status: "archived",
        visibility: "somewhere",
        current_version_id: null,
        description: null,
        updated_at: null,
      }),
      canCreate: false,
      busy: true,
    });
    expect(screen.getByRole("img", { name: "Private" })).toBeTruthy();
    expect(screen.getByText("Archived")).toBeTruthy();
    // No description, and none said to be missing.
    expect(screen.queryByText("No description yet.")).toBeNull();
    expect(screen.queryByText("Not run yet")).toBeNull();
    expect(screen.queryByRole("button", { name: /Duplicate/ })).toBeNull();
  });

  it("keeps tags and trigger configuration in the editor instead of repeating them", () => {
    card({ workflow: workflow({ tags: ["sales"], trigger_active: true }) });
    expect(screen.queryByText("sales")).toBeNull();
    expect(screen.queryByText("Active")).toBeNull();
  });

  it("keeps paused trigger details off the gallery", () => {
    card({ workflow: workflow({ trigger_active: false }) });
    expect(screen.queryByText("Paused")).toBeNull();
  });

  it("keeps run history available to a viewer without offering management or launch", async () => {
    card({ canCreate: false, canEdit: false });
    await userEvent.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    expect(screen.getByRole("menuitem", { name: "Runs of Lead follow-up" })).toHaveAttribute(
      "href",
      "/workflows/wf/runs",
    );
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Restore" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Run the published version/ })).toBeNull();
  });

  it("preserves the manual start URL for a runner without edit permission", async () => {
    card({ canCreate: false, canEdit: false, canRunLive: true });
    expect(screen.queryByRole("link", { name: /Run the published version/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    expect(
      screen.getByRole("menuitem", { name: "Run the published version of Lead follow-up" }),
    ).toHaveAttribute("href", "/workflows/wf/runs?start=published");
    expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();
  });

  it.each([
    { status: "draft" as const, current_version_id: null },
    { status: "archived" as const, current_version_id: "v1" },
  ])("does not offer formal launch for a $status definition", async (state) => {
    card({ workflow: workflow(state), canRunLive: true });
    await userEvent.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    expect(screen.queryByRole("menuitem", { name: /Run the published version/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Runs of Lead follow-up" })).toBeVisible();
  });

  it("archives a live workflow from its menu", async () => {
    const user = userEvent.setup();
    const props = card({ canEdit: true, workflow: workflow({ trigger_active: false }) });

    await user.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));

    expect(props.onArchive).toHaveBeenCalled();
  });

  it("restores an archived workflow, or deletes it after asking", async () => {
    const user = userEvent.setup();
    const props = card({
      canEdit: true,
      workflow: workflow({ status: "archived", trigger_active: false }),
    });
    expect(screen.queryByText("Paused")).toBeNull();

    await user.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    await user.click(screen.getByRole("menuitem", { name: "Restore" }));
    expect(props.onRestore).toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByText("Delete Lead follow-up?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(props.onDelete).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("Delete Lead follow-up?")).toBeNull());
  });

  it("closes the question when a delete is refused", async () => {
    const user = userEvent.setup();
    card({
      canEdit: true,
      workflow: workflow({ status: "archived" }),
      onDelete: vi.fn().mockRejectedValue(new Error("in use")),
    });

    await user.click(screen.getByRole("button", { name: "More for Lead follow-up" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByText("Delete Lead follow-up?")).toBeNull());
  });
});
