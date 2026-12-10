import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useAgentSelectionStore, useConversationStore } from "@/stores";
import { useEmbeddedChat } from "@/components/chat/embedded-chat-context";
import { ProjectTaskWorkspace } from "./project-task-workspace";
import type { Project } from "@/types/projects";
const state = vi.hoisted(() => ({
  selected: vi.fn(),
  update: vi.fn(),
  ensure: vi.fn(),
  writable: true,
  assignedAgent: null as string | null,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/use-project-tasks", () => ({
  useProjectTaskWorkspace: () => ({
    data: {
      project_id: "project",
      can_edit: state.writable,
      can_run: false,
      task: {
        id: "task",
        title: "Original task",
        description: "Task requirement",
        status: "planned",
        assignee_agent_id: state.assignedAgent,
        conversation_id: "routine",
      },
      working_conversation: { id: "working", title: "Task work" },
      source_conversation: { id: "source", title: "Source discussion" },
      runs: [
        {
          id: "task-run",
          workflow_id: "flow",
          workflow_name: "Feedback review",
          status: "succeeded",
          workflow_version_id: "v1",
          created_at: "2026-12-10",
        },
        {
          id: "old-run",
          workflow_id: "flow",
          workflow_name: "Previous review",
          status: "succeeded",
          workflow_version_id: "v0",
          created_at: "2026-12-09",
        },
      ],
    },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    update: { mutate: state.update, isPending: false, error: null },
    ensureConversation: { mutate: state.ensure, isPending: false, error: null },
  }),
}));
vi.mock("@/hooks/use-conversations", () => ({
  useConversations: () => {
    const select = useConversationStore((value) => value.setCurrentConversationId);
    return {
      selectConversation: useCallback(
        async (id: string) => {
          state.selected(id);
          select(id);
        },
        [select],
      ),
    };
  },
}));
vi.mock("@/components/chat/chat-container", () => ({
  ChatContainer: ({
    requestedConversationId,
    holdSending,
  }: {
    requestedConversationId: string;
    holdSending: boolean;
  }) => {
    const context = useEmbeddedChat();
    const agent = useAgentSelectionStore((s) => s.selectedAgentId);
    const [text, setText] = useState(() => context?.draft.read() ?? "");
    return (
      <textarea
        aria-label="Task draft"
        placeholder={context?.composerCopy?.placeholder}
        data-send-label={context?.composerCopy?.sendLabel}
        data-conversation={requestedConversationId}
        data-agent={agent}
        disabled={holdSending || !context?.canWrite}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          context?.draft.write(event.target.value);
        }}
      />
    );
  },
}));
vi.mock("./task-workflow-launcher", () => ({ TaskWorkflowLauncher: () => null }));
vi.mock("./project-native-run-view", () => ({
  ProjectNativeRunView: ({ runId, detailsOnly }: { runId: string; detailsOnly?: boolean }) => (
    <section aria-label="Native run" data-run={runId} data-details-only={detailsOnly}>
      A successful workflow
    </section>
  ),
}));
const project = { id: "project", can_use: true } as Project;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/projects/project?tab=chats&task=task&taskRun=task-run");
  state.writable = true;
  state.assignedAgent = null;
  useConversationStore.getState().reset();
  useConversationStore.getState().setCurrentConversationId("global-chat");
});
it("uses the working conversation in an isolated scope and never resumes the routine or source thread", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  expect(draft).toHaveAttribute("placeholder", "Discuss and work on this task…");
  expect(draft).toHaveAttribute("data-send-label", "Send to task conversation");
  expect(state.selected).toHaveBeenCalledWith("working");
  expect(state.selected).not.toHaveBeenCalledWith("source");
  expect(state.selected).not.toHaveBeenCalledWith("routine");
  expect(useConversationStore.getState().currentConversationId).toBe("global-chat");
  expect(screen.getByRole("link", { name: "View source discussion" })).toHaveAttribute(
    "href",
    "/chat?id=source",
  );
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-run",
    "task-run",
  );
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-details-only",
    "true",
  );
});
it("preserves the mounted chat and draft while inspecting the run graph and returning", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Unsent exact task draft");
  await userEvent.click(screen.getByRole("button", { name: "Workflow runs" }));
  expect(screen.queryByRole("textbox", { name: "Task draft" })).toBeNull();
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-details-only",
    "false",
  );
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Unsent exact task draft");
  expect(state.update).not.toHaveBeenCalled();
});
it("changes task status only on explicit user selection, not a successful run", () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(state.update).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole("combobox", { name: "Task status" }), {
    target: { value: "done" },
  });
  expect(state.update).toHaveBeenCalledWith("done");
});
it.each([null, "assigned-agent"])(
  "starts empty task work with its assigned or project-default assistant (%s)",
  async (assigned) => {
    state.assignedAgent = assigned;
    render(
      <ProjectTaskWorkspace
        project={{ ...project, default_agent_id: "project-agent" }}
        taskId="task"
        onBack={vi.fn()}
      />,
    );
    expect(await screen.findByRole("textbox", { name: "Task draft" })).toHaveAttribute(
      "data-agent",
      assigned ?? "project-agent",
    );
  },
);
it("restores the same authorized historical run after remounting without starting work", async () => {
  const view = render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Task workflow run" }),
    "old-run",
  );
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute("data-run", "old-run");
  expect(new URL(window.location.href).searchParams.get("taskRun")).toBe("old-run");
  view.unmount();
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute("data-run", "old-run");
  expect(state.ensure).not.toHaveBeenCalled();
  expect(state.update).not.toHaveBeenCalled();
});
it("never opens an unknown or another task's run from the URL", () => {
  window.history.replaceState({}, "", "/projects/project?task=task&taskRun=foreign-run");
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("region", { name: "Native run" })).not.toHaveAttribute(
    "data-run",
    "foreign-run",
  );
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-run",
    "task-run",
  );
});
