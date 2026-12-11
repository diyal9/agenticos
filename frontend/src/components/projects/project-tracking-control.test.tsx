import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, Button } from "@/components/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { trackingProject as project } from "@/test-utils/project-tracking";
import type { ProjectTracking, ProjectTrackingCreate } from "@/lib/project-tracking-api";
import { ProjectTrackingControl } from "./project-tracking-control";
const state = vi.hoisted(() => ({
  loading: false,
  error: null as Error | null,
  data: null as ProjectTracking | null,
  allowed: true,
  save: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("@/hooks/use-project-tracking", () => ({
  useProjectTracking: () => ({
    data: state.data,
    error: state.error,
    isLoading: state.loading,
    refetch: state.retry,
    create: { mutate: state.save, isPending: false },
  }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => state.allowed }),
}));
vi.mock("./project-tracking-dialog", () => ({
  ProjectTrackingDialog: ({
    onCreate,
    onClose,
  }: {
    onCreate: (data: ProjectTrackingCreate, close: () => void) => void;
    onClose: () => void;
  }) => (
    <button
      onClick={() =>
        onCreate(
          {
            base_agent_id: "a",
            base_version_id: "v",
            source_review_token: "review",
            publish_and_start: true,
            agent_name: "Tracker",
            table_name: "Tasks",
            table_visibility: "private",
            interval_seconds: 86400,
          },
          onClose,
        )
      }
    >
      Confirm setup
    </button>
  ),
}));
beforeEach(() => {
  state.loading = false;
  state.error = null;
  state.data = null;
  state.allowed = true;
  state.save.mockReset();
  state.retry.mockReset();
});
const tracker: ProjectTracking = {
  id: "setup",
  project_id: "launch",
  agent_id: "agent",
  agent_version_id: "v",
  trigger_id: "routine",
  table_id: "tasks",
  conversation_id: "chat",
};
it("offers creation only to an entitled caller and keeps it disabled while loading", () => {
  state.allowed = false;
  const view = render(<ProjectTrackingControl project={project} />);
  expect(view.container).toBeEmptyDOMElement();
  state.loading = true;
  state.allowed = true;
  view.rerender(<ProjectTrackingControl project={project} />);
  const create = screen.getByRole("button", { name: "Automate task updates" });
  expect(create).toBeDisabled();
  expect(create).toHaveAttribute("data-tour", "project-tracking-create");
});
it("opens review and waits for successful creation before closing", async () => {
  render(<ProjectTrackingControl project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Automate task updates" }));
  expect(state.save).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Confirm setup" }));
  const call = state.save.mock.calls[0];
  expect(call?.[0]).toEqual(expect.objectContaining({ publish_and_start: true }));
  call?.[1].onSuccess();
});
it("links to the tracking agent once there is one, even for a caller who cannot create", () => {
  state.data = tracker;
  state.allowed = false;
  render(<ProjectTrackingControl project={project} />);
  expect(screen.getByRole("link", { name: "Tracking agent" })).toHaveAttribute(
    "href",
    "/agents/agent",
  );
});
it("retries a failed tracker lookup", async () => {
  state.error = new Error("Offline");
  render(<ProjectTrackingControl project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Retry project tracker" }));
  expect(state.retry).toHaveBeenCalledOnce();
});

it.each(["error", "stale tracker"])(
  "closes creation on permission revocation with %s and requires a fresh intent after regrant",
  async (condition) => {
    const view = render(<ProjectTrackingControl project={project} />);
    await userEvent.click(screen.getByRole("button", { name: "Automate task updates" }));
    expect(screen.getByRole("button", { name: "Confirm setup" })).toBeInTheDocument();
    state.allowed = false;
    if (condition === "error") state.error = new Error("Offline");
    else state.data = tracker;
    view.rerender(<ProjectTrackingControl project={project} />);
    expect(screen.queryByRole("button", { name: "Confirm setup" })).not.toBeInTheDocument();
    state.allowed = true;
    state.error = null;
    state.data = null;
    view.rerender(<ProjectTrackingControl project={project} />);
    expect(screen.queryByRole("button", { name: "Confirm setup" })).not.toBeInTheDocument();
    expect(state.save).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Automate task updates" }));
    expect(screen.getByRole("button", { name: "Confirm setup" })).toBeInTheDocument();
  },
);

function menuHost(item: import("react").ReactNode) {
  return (
    <div>
      <p>Task table remains</p>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Task actions</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>{item}</DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
it("keeps the setup dialog open after its menu closes and retains the table host", async () => {
  render(<ProjectTrackingControl project={project}>{menuHost}</ProjectTrackingControl>);
  await userEvent.click(screen.getByRole("button", { name: "Task actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Automate task updates" }));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByRole("button", { name: "Confirm setup" })).toBeVisible();
  expect(screen.getByText("Task table remains")).toBeVisible();
  expect(state.save).not.toHaveBeenCalled();
});
it("keeps a reader's table visible when the tracker has no available menu action", () => {
  state.allowed = false;
  render(
    <ProjectTrackingControl project={project}>
      {(item) => <div>Read task rows{item}</div>}
    </ProjectTrackingControl>,
  );
  expect(screen.getByText("Read task rows")).toBeVisible();
  expect(screen.queryByText("Automate task updates")).toBeNull();
});
it("retains tracker load retry and the existing tracker link in menu presentation", async () => {
  state.error = new Error("Offline");
  const view = render(
    <ProjectTrackingControl project={project}>{menuHost}</ProjectTrackingControl>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Task actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Retry project tracker" }));
  expect(state.retry).toHaveBeenCalledOnce();
  state.error = null;
  state.data = tracker;
  state.allowed = false;
  view.rerender(<ProjectTrackingControl project={project}>{menuHost}</ProjectTrackingControl>);
  await userEvent.click(screen.getByRole("button", { name: "Task actions" }));
  expect(screen.getByRole("menuitem", { name: "Tracking agent" })).toHaveAttribute(
    "href",
    "/agents/agent",
  );
});

it("refreshes its task-board host only after tracker creation actually succeeds", async () => {
  const refresh = vi.fn();
  render(
    <ProjectTrackingControl project={project} onCreated={refresh}>
      {menuHost}
    </ProjectTrackingControl>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Task actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Automate task updates" }));
  await userEvent.click(screen.getByRole("button", { name: "Confirm setup" }));
  expect(refresh).not.toHaveBeenCalled();
  state.save.mock.calls[0]?.[1].onSuccess();
  expect(refresh).toHaveBeenCalledOnce();
});
