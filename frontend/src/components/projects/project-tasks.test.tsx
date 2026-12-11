import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { trackingProject as project } from "@/test-utils/project-tracking";
import type { OpenTableTask } from "@/components/tables/table-detail";
import type { TaskBoard } from "@/lib/tasks-api";
import { ProjectTasks } from "./project-tasks";

vi.mock("./project-tracking-control", () => ({
  ProjectTrackingControl: ({
    children,
    onCreated,
  }: {
    children: (item: import("react").ReactNode) => import("react").ReactNode;
    onCreated: () => void;
  }) => (
    <>
      {children(null)}
      {state.showTracker && <button onClick={onCreated}>Create tracker fixture</button>}
    </>
  ),
}));
const state = vi.hoisted(() => ({
  boards: [] as TaskBoard[],
  loading: false,
  error: null as Error | null,
  allowed: true,
  ensure: vi.fn(),
  refetch: vi.fn(),
  begin: vi.fn(),
  beginFails: false,
  showTracker: false,
}));
vi.mock("@/hooks/use-project-tasks", () => ({
  useBeginTaskWork: () => ({ mutate: state.begin }),
  useProjectTasks: () => ({
    data: {
      board: state.boards.find((item) => item.scope_id === project.id) ?? null,
      can_create: state.allowed,
    },
    isLoading: state.loading,
    error: state.error,
    refetch: state.refetch,
    refresh: state.refetch,
  }),
}));
vi.mock("@/hooks/use-durable-tasks", () => ({
  useDurableTasks: () => ({
    boards: {
      data: state.loading ? undefined : state.boards,
      isLoading: state.loading,
      error: new Error("Global boards forbidden"),
      refetch: state.refetch,
    },
    ensure: { mutate: state.ensure, isPending: false },
  }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => state.allowed }),
}));
vi.mock("@/components/tables/table-detail", () => ({
  TableDetail: ({
    id,
    embedded,
    onOpenTask,
    projectTaskBoard,
  }: {
    id: string;
    embedded?: boolean;
    onOpenTask?: OpenTableTask;
    projectTaskBoard?: TaskBoard;
  }) => (
    <>
      <p data-project-board={projectTaskBoard?.id}>{`table ${id}${embedded ? " embedded" : ""}`}</p>
      <button onClick={() => onOpenTask?.("record-task", { created: false })}>
        Open existing task
      </button>
      <button onClick={() => onOpenTask?.("created-task", { created: true })}>
        Create project task
      </button>
    </>
  ),
}));

const board = (scopeId: string, tableId: string): TaskBoard => ({
  id: `board-${tableId}`,
  scope_kind: "project",
  scope_id: scopeId,
  scope_name: null,
  can_edit: true,
  table_id: tableId,
});

beforeEach(() => {
  state.boards = [];
  state.loading = false;
  state.error = null;
  state.allowed = true;
  state.beginFails = false;
  state.showTracker = false;
  state.begin.mockReset().mockImplementation((_id, callbacks) => {
    if (state.beginFails) callbacks.onError(new Error("Conversation refused"));
    else callbacks.onSuccess();
  });
  state.ensure.mockReset();
  state.refetch.mockReset();
});

it("shows this project's own board in place, not another project's", () => {
  state.boards = [board("other", "t-other"), board(project.id, "t-mine")];
  render(<ProjectTasks project={project} />);
  expect(screen.getByText("table t-mine embedded")).toBeInTheDocument();
});

it("starts the project's board for someone who may create tables", async () => {
  render(<ProjectTasks project={{ ...project, can_use: true }} />);
  expect(screen.getByText("No tasks here yet")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Start a task table" }));
  expect(state.ensure).toHaveBeenCalledWith(
    { kind: "project", id: project.id },
    expect.any(Object),
  );
  state.ensure.mock.calls[0]?.[1].onSuccess();
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("does not require tracker write controls when a reader opens an existing board", () => {
  state.boards = [board(project.id, "t-mine")];
  render(<ProjectTasks project={{ ...project, can_use: false }} />);
  expect(screen.getByText("table t-mine embedded")).toBeVisible();
  expect(state.ensure).not.toHaveBeenCalled();
  expect(state.begin).not.toHaveBeenCalled();
});

it("refreshes the visible task board after its tracker is created explicitly", async () => {
  state.boards = [board(project.id, "t-mine")];
  state.showTracker = true;
  render(<ProjectTasks project={{ ...project, can_use: true }} />);
  expect(state.refetch).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Create tracker fixture" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("offers no start to a reader who cannot create tables", () => {
  state.allowed = false;
  render(<ProjectTasks project={{ ...project, can_use: true }} />);
  expect(screen.getByText("No tasks here yet")).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("retries a failed board lookup instead of calling the project empty", async () => {
  state.error = new Error("Offline");
  render(<ProjectTasks project={project} />);
  expect(screen.queryByText("No tasks here yet")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("opens an existing row without creating a conversation", async () => {
  state.boards = [board(project.id, "t-mine")];
  const onOpen = vi.fn();
  render(<ProjectTasks project={project} onOpenTask={onOpen} />);
  await userEvent.click(screen.getByRole("button", { name: "Open existing task" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("record-task");
  expect(state.begin).not.toHaveBeenCalled();
});
it.each([false, true])(
  "ensures the created task conversation and retains the same task on failure (%s)",
  async (fails) => {
    state.boards = [board(project.id, "t-mine")];
    state.beginFails = fails;
    const onOpen = vi.fn();
    render(<ProjectTasks project={project} onOpenTask={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "Create project task" }));
    expect(state.begin).toHaveBeenCalledWith("created-task", expect.any(Object));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("created-task");
    expect(state.ensure).not.toHaveBeenCalled();
  },
);

it("uses the authorized project board even when the global board catalog is forbidden", () => {
  state.boards = [board(project.id, "t-mine")];
  state.allowed = false;
  render(<ProjectTasks project={project} />);
  expect(screen.getByText("table t-mine embedded")).toHaveAttribute(
    "data-project-board",
    "board-t-mine",
  );
  expect(screen.queryByText("Global boards forbidden")).toBeNull();
});
