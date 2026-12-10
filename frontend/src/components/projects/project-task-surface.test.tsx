import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ProjectTaskSurface } from "./project-task-surface";
import type { Project } from "@/types/projects";
import type { DurableTask } from "@/lib/tasks-api";
const state = vi.hoisted(() => ({
  params: new URLSearchParams(),
  canCreate: true,
  loading: false,
  failure: false,
  beginFails: false,
  create: vi.fn(),
  begin: vi.fn(),
  refetch: vi.fn(),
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
  useProjectTasks: () => ({
    isLoading: state.loading,
    error: state.failure ? new Error("offline") : null,
    data: { board: null, can_create: state.canCreate, items: [task], has_more: false },
    refetch: state.refetch,
    create: { mutate: state.create, isPending: false, error: null },
    begin: { mutate: state.begin, isPending: false },
  }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
const project = { id: "project", name: "A project", can_use: true } as Project;
beforeEach(() => {
  state.params = new URLSearchParams();
  state.canCreate = true;
  state.loading = false;
  state.failure = false;
  state.beginFails = false;
  vi.clearAllMocks();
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
