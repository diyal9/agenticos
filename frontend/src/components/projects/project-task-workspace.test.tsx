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
  noRuns: false,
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
      runs: state.noRuns
        ? []
        : [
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
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRun: (runId: string) => ({
    run: { id: runId, status: "succeeded", output: { text: "Delivered answer" } },
    graph: {
      nodes: [
        { id: "collect", label: "Collect evidence", definition_id: "start" },
        { id: "review", label: "Review evidence", definition_id: "output" },
      ],
      edges: [],
    },
    nodes: [{ id: "node-run", node_instance_id: "collect", status: "succeeded" }],
    files: [],
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  }),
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
  ProjectNativeRunView: ({
    runId,
    detailsOnly,
    selectedNodeId,
    onNodeSelect,
  }: {
    runId: string;
    detailsOnly?: boolean;
    selectedNodeId?: string | null;
    onNodeSelect?: (nodeId: string) => void;
  }) => (
    <section
      aria-label="Native run"
      data-run={runId}
      data-details-only={String(Boolean(detailsOnly))}
      data-selected-node={selectedNodeId}
    >
      A successful workflow
      <button type="button" onClick={() => onNodeSelect?.("review")}>
        Select graph review
      </button>
    </section>
  ),
}));
const project = { id: "project", can_use: true } as Project;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/projects/project?tab=chats&task=task&taskRun=task-run");
  state.writable = true;
  state.assignedAgent = null;
  state.noRuns = false;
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
  expect(screen.getByRole("list", { name: "Workflow nodes" })).toHaveTextContent(
    "Collect evidence",
  );
  await userEvent.click(screen.getByRole("button", { name: "More task actions" }));
  expect(screen.getByRole("menu")).toHaveTextContent("Task requirement");
  expect(screen.getByRole("menuitem", { name: "View source discussion" })).toHaveAttribute(
    "href",
    "/chat?id=source",
  );
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  expect(screen.getByRole("complementary", { name: "Show work panel" })).toHaveTextContent(
    "Delivered answer",
  );
});
it("preserves the mounted chat and draft while inspecting the run graph and returning", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Unsent exact task draft");
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  expect(screen.queryByRole("textbox", { name: "Task draft" })).toBeNull();
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-details-only",
    "false",
  );
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Unsent exact task draft");
  expect(state.update).not.toHaveBeenCalled();
});
it("keeps the same chat scope and unsent draft while collapsing and reopening the work panel", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Draft held through panel changes");
  await userEvent.click(screen.getByRole("button", { name: "Hide work panel" }));
  expect(screen.queryByRole("complementary", { name: "Show work panel" })).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  await userEvent.click(screen.getAllByRole("button", { name: "Show work panel" })[0]);
  expect(screen.getByRole("complementary", { name: "Show work panel" })).toBeInTheDocument();
  expect(draft).toHaveValue("Draft held through panel changes");
});
it("opens the mobile work sheet without replacing the task chat or its draft", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Mobile draft");
  await userEvent.click(screen.getByRole("button", { name: "Show work panel" }));
  expect(screen.getByRole("dialog", { name: "Workflow runs" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  expect(screen.getByRole("dialog", { name: "Delivery" })).toHaveTextContent("Delivered answer");
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Mobile draft");
});
it("keeps the same discussion draft while a graph selection replaces the left node and context", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Unsent review notes");
  await userEvent.click(screen.getByRole("button", { name: /Collect evidence/ }));
  expect(screen.getByText("Viewing node: Collect evidence")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  await userEvent.click(screen.getByRole("button", { name: "Select graph review" }));
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Review evidence" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Unsent review notes");
});
it("opens one native detail surface in the delivery sheet and keeps selection in sync", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  await userEvent.click(screen.getByRole("button", { name: "Review run details" }));
  expect(screen.getAllByRole("region", { name: "Native run" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Select graph review" }));
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-selected-node",
    "review",
  );
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  expect(screen.getByRole("button", { name: "Review evidence" })).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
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
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  expect(screen.getByRole("complementary", { name: "Show work panel" })).toHaveTextContent(
    "Delivered answer",
  );
  expect(new URL(window.location.href).searchParams.get("taskRun")).toBe("old-run");
  view.unmount();
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("combobox", { name: "Task workflow run" })).toHaveValue("old-run");
  expect(state.ensure).not.toHaveBeenCalled();
  expect(state.update).not.toHaveBeenCalled();
});
it("never opens an unknown or another task's run from the URL", () => {
  window.history.replaceState({}, "", "/projects/project?task=task&taskRun=foreign-run");
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("combobox", { name: "Task workflow run" })).toHaveValue("task-run");
});
it("renders an empty workflow state with no selected run or node", () => {
  state.noRuns = true;
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("combobox", { name: "Task workflow run" })).toBeDisabled();
  expect(screen.getByRole("complementary", { name: "Show work panel" })).toHaveTextContent(
    "No workflow has run for this task yet.",
  );
  fireEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  expect(screen.getByRole("complementary", { name: "Show work panel" })).toHaveTextContent(
    "No final output yet",
  );
  expect(screen.queryByText(/Viewing node:/)).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Native run" })).not.toBeInTheDocument();
});
