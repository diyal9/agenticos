import { beforeEach, expect, it, vi } from "vitest";
import { apiClient } from "@/lib/api-client";
import {
  getProjectTaskBoard,
  getProjectTaskWorkspace,
  createProjectTask,
  ensureTaskWorkingConversation,
  startTaskWorkflow,
} from "./project-task-api";
vi.mock("@/lib/api-client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
beforeEach(() => vi.clearAllMocks());
it("reads task records and workspace through their distinct authorized endpoints", async () => {
  const signal = new AbortController().signal;
  await getProjectTaskBoard("p/id", 50, signal);
  expect(apiClient.get).toHaveBeenCalledWith("/projects/p%2Fid/task-board", {
    signal,
    params: { skip: "50", limit: "50" },
  });
  await getProjectTaskWorkspace("task/id", signal);
  expect(apiClient.get).toHaveBeenLastCalledWith("/tasks/task%2Fid/workspace", { signal });
});
it("keeps a source discussion separate from the explicitly ensured working conversation", async () => {
  const input = {
    title: "Brief",
    description: "Original requirement",
    source_conversation_id: "source",
    external_id: "stable",
  };
  await createProjectTask("p", input);
  expect(apiClient.post).toHaveBeenCalledWith("/projects/p/task-board/tasks", input);
  await ensureTaskWorkingConversation("task/id");
  expect(apiClient.post).toHaveBeenLastCalledWith("/tasks/task%2Fid/working-conversation", {});
});
it("sends the task revision and stable workflow request identity without a fabricated run", async () => {
  const input = {
    workflow_id: "flow",
    input: { text: "feedback" },
    expected_revision: 7,
    client_request_id: "same-request",
  };
  await startTaskWorkflow("task", input);
  expect(apiClient.post).toHaveBeenCalledWith("/tasks/task/workflow-runs", input);
});

it("sends normalized search and status before server pagination, omitting blank search", async () => {
  const signal = new AbortController().signal;
  await getProjectTaskBoard("project", 50, signal, { q: "  label & notes  ", status: "done" });
  expect(apiClient.get).toHaveBeenLastCalledWith("/projects/project/task-board", {
    signal,
    params: { skip: "50", limit: "50", q: "label & notes", status: "done" },
  });
  await getProjectTaskBoard("project", 0, signal, { q: "   " });
  expect(apiClient.get).toHaveBeenLastCalledWith("/projects/project/task-board", {
    signal,
    params: { skip: "0", limit: "50" },
  });
});
