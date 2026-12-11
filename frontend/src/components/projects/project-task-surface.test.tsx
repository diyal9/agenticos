import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectTaskSurface } from "./project-task-surface";
import type { Project } from "@/types/projects";
import type { DurableTask } from "@/lib/tasks-api";
import { ApiError } from "@/lib/api-error";
const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  canCreate: true,
  loading: false,
  filteredPending: false,
  failure: false,
  beginFails: false,
  createError: null as Error | null,
  create: vi.fn(),
  begin: vi.fn(),
  refetch: vi.fn(),
  list: vi.fn<
    (
      projectId: string,
      skip: number,
      filters?: { q?: string; status?: string },
    ) => {
      items: DurableTask[];
      has_more: boolean;
    }
  >(),
}));
vi.mock("@/hooks/use-url-state", async () => {
  const { useState } = await import("react");
  return {
    useUrlState: (key: string) => {
      const [value, set] = useState(state.params.get(key));
      return [
        value,
        (next: string | null) => {
          if (next === null) state.params.delete(key);
          else state.params.set(key, next);
          set(next);
        },
      ];
    },
  };
});
vi.mock("@/components/projects/project-task-workspace", () => ({
  ProjectTaskWorkspace: ({ taskId, onBack }: { taskId: string; onBack: () => void }) => (
    <section aria-label="Task workspace">
      <p>{taskId}</p>
      <button onClick={onBack}>Return to task list</button>
    </section>
  ),
}));
const task: DurableTask = {
  id: "task-1",
  title: "Validate prototype",
  description: "Keep this exact requirement",
  status: "planned",
  table_id: "table",
  board_id: "board",
  scope: "project",
  scope_id: "project",
  revision: 1,
  conversation_id: null,
  outcome_id: null,
  created_at: "2026-12-10T00:00:00Z",
  assignee_user_id: null,
  assignee_agent_id: null,
  start_at: null,
  due_at: null,
  next_actor: "user",
};
vi.mock("@/hooks/use-project-tasks", () => ({
  useProjectTasks: (projectId: string, skip = 0, filters?: { q?: string; status?: string }) => ({
    isLoading: state.loading || (state.filteredPending && Boolean(filters?.q)),
    error: state.failure ? new Error("offline") : null,
    data:
      state.loading || (state.filteredPending && Boolean(filters?.q))
        ? undefined
        : { board: null, can_create: state.canCreate, ...state.list(projectId, skip, filters) },
    refetch: state.refetch,
    create: { mutate: state.create, isPending: false, error: state.createError },
    begin: { mutate: state.begin, isPending: false },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const project = { id: "project", name: "A project", can_use: true } as Project;
beforeEach(() => {
  state.params = new URLSearchParams();
  state.canCreate = true;
  state.loading = false;
  state.filteredPending = false;
  state.failure = false;
  state.beginFails = false;
  state.createError = null;
  vi.clearAllMocks();
  state.list.mockReturnValue({ items: [task], has_more: false });
  state.create.mockImplementation((_input, options) => options.onSuccess(task));
  state.begin.mockImplementation((_id, options) =>
    state.beginFails ? options.onError(new Error("offline")) : options.onSuccess({ id: "work" }),
  );
});
it("opens the task record inside the project and returns without opening global chat", async () => {
  render(<ProjectTaskSurface project={project} />);
  await userEvent.click(screen.getByRole("button", { name: /Validate prototype/ }));
  expect(state.params.get("task")).toBe("task-1");
  expect(state.params.get("tab")).toBe("chats");
  expect(screen.getByRole("region", { name: "Task workspace" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Return to task list" }));
  expect(screen.getByRole("button", { name: /Validate prototype/ })).toBeVisible();
  expect(state.params.has("task")).toBe(false);
});
it("uses backend can_create even before a board exists", () => {
  state.canCreate = false;
  render(<ProjectTaskSurface project={project} />);
  expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  expect(screen.getByRole("button", { name: /Validate prototype/ })).toBeVisible();
});
it.each([false, true])(
  "creates once, ensures the stable working chat and preserves the task if ensure fails (%s)",
  async (fails) => {
    state.params.set("task", "new");
    state.beginFails = fails;
    render(<ProjectTaskSurface project={project} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Task" }), "Exact task title");
    await userEvent.type(
      screen.getByRole("textbox", { name: "Instructions or context" }),
      "Exact task description",
    );
    await userEvent.click(screen.getByRole("button", { name: "Create task" }));
    expect(state.create).toHaveBeenCalledOnce();
    expect(state.create.mock.calls[0]?.[0]).toMatchObject({
      title: "Exact task title",
      description: "Exact task description",
      external_id: expect.any(String),
    });
    expect(state.begin).toHaveBeenCalledWith("task-1", expect.any(Object));
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Task workspace" })).toBeVisible(),
    );
    expect(state.params.get("task")).toBe("task-1");
  },
);
it("keeps loading, failure and retry distinct from an empty task list", () => {
  state.failure = true;
  render(<ProjectTaskSurface project={project} />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
it("shows the compact progress list even when a task workspace query remains", () => {
  state.params.set("task", "task-1");
  render(<ProjectTaskSurface project={project} listOnly />);
  expect(screen.getByRole("button", { name: /Validate prototype/ })).toBeVisible();
  expect(screen.queryByRole("region", { name: "Task workspace" })).toBeNull();
});
it("drops a prior task's selected run when opening a task or returning to the list", async () => {
  state.params.set("taskRun", "another-task-run");
  render(<ProjectTaskSurface project={project} />);
  await userEvent.click(screen.getByRole("button", { name: /Validate prototype/ }));
  expect(state.params.has("taskRun")).toBe(false);
  state.params.set("taskRun", "old-run");
  await userEvent.click(screen.getByRole("button", { name: "Return to task list" }));
  expect(state.params.has("taskRun")).toBe(false);
});

it("finds a task beyond the current page through server search without title-only refiltering", async () => {
  const later = {
    ...task,
    id: "later",
    title: "Later delivery",
    description: "Matched by another stored text field",
  };
  state.list.mockImplementation((_projectId, skip, filters) => ({
    items:
      filters?.q?.trim() === "needle"
        ? [later]
        : skip
          ? [{ ...task, title: "Second page" }]
          : [task],
    has_more: !filters?.q && skip === 0,
  }));
  render(<ProjectTaskSurface project={project} />);
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.list).toHaveBeenLastCalledWith("project", 50, { q: "", status: undefined });
  const search = screen.getByRole("textbox", { name: "Search tasks" });
  expect(search).toHaveAttribute("maxlength", "160");
  fireEvent.change(search, { target: { value: "needle" } });
  expect(state.list).toHaveBeenLastCalledWith("project", 0, { q: "needle", status: undefined });
  expect(screen.getByRole("button", { name: /Later delivery/ })).toBeVisible();
});

it("resets pagination for status changes and clearing search while retaining the other filter", async () => {
  state.list.mockImplementation((_projectId, skip, filters) => ({
    items: [{ ...task, status: filters?.status === "done" ? "done" : "planned" }],
    has_more: skip === 0,
  }));
  render(<ProjectTaskSurface project={project} />);
  const search = screen.getByRole("textbox", { name: "Search tasks" });
  fireEvent.change(search, { target: { value: "needle" } });
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Task status filter" }), {
    target: { value: "done" },
  });
  expect(state.list).toHaveBeenLastCalledWith("project", 0, { q: "needle", status: "done" });
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.change(search, { target: { value: "" } });
  expect(state.list).toHaveBeenLastCalledWith("project", 0, { q: "", status: "done" });
});

it("starts another project's list on page zero with fresh search and status", async () => {
  state.list.mockImplementation((_projectId, skip) => ({ items: [task], has_more: skip === 0 }));
  const { rerender } = render(<ProjectTaskSurface project={project} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Search tasks" }), {
    target: { value: "old query" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Task status filter" }), {
    target: { value: "done" },
  });
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.list).toHaveBeenLastCalledWith("project", 50, { q: "old query", status: "done" });
  rerender(<ProjectTaskSurface project={{ ...project, id: "other-project" }} />);
  expect(state.list).toHaveBeenLastCalledWith("other-project", 0, { q: "", status: undefined });
  expect(screen.getByRole("textbox", { name: "Search tasks" })).toHaveValue("");
  expect(screen.getByRole("combobox", { name: "Task status filter" })).toHaveValue("all");
});

it("keeps search mounted and focused while uncached filter queries are loading", async () => {
  state.filteredPending = true;
  const { rerender } = render(<ProjectTaskSurface project={project} />);
  const search = screen.getByRole("textbox", { name: "Search tasks" });
  await userEvent.type(search, "abc");
  expect(search).toHaveValue("abc");
  expect(search).toHaveFocus();
  expect(screen.getByRole("textbox", { name: "Search tasks" })).toBe(search);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  expect(screen.queryByText("No tasks match these filters.")).toBeNull();
  expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  state.filteredPending = false;
  rerender(<ProjectTaskSurface project={project} />);
  expect(search).toHaveValue("abc");
  expect(search).toHaveFocus();
  expect(screen.getByRole("button", { name: /Validate prototype/ })).toBeVisible();
});

it("keeps search usable after a failed filter read and offers its explicit retry", async () => {
  const { rerender } = render(<ProjectTaskSurface project={project} />);
  const search = screen.getByRole("textbox", { name: "Search tasks" });
  await userEvent.type(search, "abc");
  state.failure = true;
  rerender(<ProjectTaskSurface project={project} />);
  expect(screen.getByRole("textbox", { name: "Search tasks" })).toBe(search);
  expect(search).toHaveFocus();
  expect(screen.queryByText("No tasks match these filters.")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("does not infer create authority while the initial list or creation request is loading", () => {
  state.loading = true;
  const { unmount } = render(<ProjectTaskSurface project={project} />);
  expect(screen.getByRole("textbox", { name: "Search tasks" })).toBeVisible();
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "New task" })).toBeNull();
  unmount();
  state.params.set("task", "new");
  render(<ProjectTaskSurface project={project} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Task" })).toBeNull();
});

it("refuses a task creation deep link when its project read fails or grants no create authority", () => {
  state.params.set("task", "new");
  state.failure = true;
  const view = render(<ProjectTaskSurface project={project} />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
  expect(screen.queryByRole("textbox", { name: "Task" })).toBeNull();
  state.failure = false;
  state.canCreate = false;
  view.rerender(<ProjectTaskSurface project={project} />);
  expect(screen.getByRole("alert")).toBeVisible();
  expect(screen.queryByRole("textbox", { name: "Task" })).toBeNull();
  expect(state.create).not.toHaveBeenCalled();
});

it("returns to the preceding task page and lets either create cancel control return without a write", () => {
  state.list.mockImplementation((_projectId, skip) => ({ items: [task], has_more: skip === 0 }));
  const view = render(<ProjectTaskSurface project={project} />);
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(state.list).toHaveBeenLastCalledWith("project", 50, expect.any(Object));
  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(state.list).toHaveBeenLastCalledWith("project", 0, expect.any(Object));
  fireEvent.click(screen.getByRole("button", { name: "New task" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(state.params.has("task")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "New task" }));
  fireEvent.click(screen.getByRole("button", { name: "Back to tasks" }));
  expect(state.params.has("task")).toBe(false);
  expect(state.create).not.toHaveBeenCalled();
  view.unmount();
});

it("distinguishes a genuinely empty project from search-only and status-only misses", () => {
  state.list.mockReturnValue({ items: [], has_more: false });
  render(<ProjectTaskSurface project={project} />);
  expect(screen.getByText("No tasks here yet")).toBeVisible();
  fireEvent.change(screen.getByRole("textbox", { name: "Search tasks" }), {
    target: { value: "missing" },
  });
  expect(screen.getByText("No tasks match these filters.")).toBeVisible();
  fireEvent.change(screen.getByRole("combobox", { name: "Task status filter" }), {
    target: { value: "done" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: "Search tasks" }), {
    target: { value: "" },
  });
  expect(screen.getByText("No tasks match these filters.")).toBeVisible();
  fireEvent.change(screen.getByRole("combobox", { name: "Task status filter" }), {
    target: { value: "all" },
  });
  expect(screen.getByText("No tasks here yet")).toBeVisible();
});

it("preserves entered requirements and the request identity when task creation is retried", () => {
  state.params.set("task", "new");
  state.create.mockImplementationOnce(() => {});
  const view = render(<ProjectTaskSurface project={project} />);
  const title = screen.getByRole("textbox", { name: "Task" });
  const description = screen.getByRole("textbox", { name: "Instructions or context" });
  fireEvent.change(title, { target: { value: "Keep this title" } });
  fireEvent.change(description, { target: { value: "Keep these requirements" } });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  state.createError = new ApiError(503, "Raw backend refusal", { code: "BACKEND_UNAVAILABLE" });
  view.rerender(<ProjectTaskSurface project={project} />);
  expect(title).toHaveValue("Keep this title");
  expect(description).toHaveValue("Keep these requirements");
  expect(screen.queryByText("Raw backend refusal")).toBeNull();
  expect(state.begin).not.toHaveBeenCalled();
  state.createError = null;
  view.rerender(<ProjectTaskSurface project={project} />);
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  expect(state.create.mock.calls[1]?.[0]).toEqual(state.create.mock.calls[0]?.[0]);
  expect(state.params.get("task")).toBe(task.id);
});
