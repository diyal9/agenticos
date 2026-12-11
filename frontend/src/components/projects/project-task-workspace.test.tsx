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
  loading: false,
  error: null as Error | null,
  missingData: false,
  projectId: "project",
  noConversation: false,
  noSource: false,
  noDescription: false,
  updatePending: false,
  ensurePending: false,
  updateError: null as Error | null,
  ensureError: null as Error | null,
  refetch: vi.fn(),
  canRun: false,
  nodeError: null as Error | null,
  noGraph: false,
  emptyGraph: false,
  blankLabel: false,
  nodeRefetch: vi.fn(),
  chatError: null as string | null,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/use-project-tasks", () => ({
  useProjectTaskWorkspace: () => ({
    data: state.missingData
      ? undefined
      : {
          project_id: state.projectId,
          can_edit: state.writable,
          can_run: state.canRun,
          task: {
            id: "task",
            title: "Original task",
            description: state.noDescription ? null : "Task requirement",
            status: "planned",
            assignee_agent_id: state.assignedAgent,
            conversation_id: "routine",
          },
          working_conversation: state.noConversation ? null : { id: "working", title: "Task work" },
          source_conversation: state.noSource ? null : { id: "source", title: "Source discussion" },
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
    isLoading: state.loading,
    error: state.error,
    refetch: state.refetch,
    update: { mutate: state.update, isPending: state.updatePending, error: state.updateError },
    ensureConversation: {
      mutate: state.ensure,
      isPending: state.ensurePending,
      error: state.ensureError,
    },
  }),
}));
vi.mock("@/hooks/use-conversations", () => ({
  useConversations: () => {
    const select = useConversationStore((value) => value.setCurrentConversationId);
    const setError = useConversationStore((value) => value.setError);
    return {
      selectConversation: useCallback(
        async (id: string) => {
          state.selected(id);
          select(id);
          setError(state.chatError);
        },
        [select, setError],
      ),
    };
  },
}));
vi.mock("@/hooks/use-workflow-runs", () => ({
  useWorkflowRun: (runId: string) => ({
    run: state.noGraph
      ? null
      : { id: runId, status: "succeeded", output: { text: "Delivered answer" } },
    graph: state.noGraph
      ? null
      : {
          nodes: state.emptyGraph
            ? []
            : [
                { id: "collect", label: "Collect evidence", definition_id: "start" },
                {
                  id: "review",
                  label: state.blankLabel ? "  " : "Review evidence",
                  definition_id: "output",
                },
              ],
          edges: [],
        },
    nodes: [{ id: "node-run", node_instance_id: "collect", status: "succeeded" }],
    files: [],
    isLoading: false,
    error: state.nodeError,
    refetch: state.nodeRefetch,
  }),
}));
vi.mock("@/components/chat/chat-container", () => ({
  ChatContainer: ({
    requestedConversationId,
    holdSending,
    emptyState,
  }: {
    requestedConversationId: string;
    holdSending: boolean;
    emptyState: () => React.ReactNode;
  }) => {
    const context = useEmbeddedChat();
    const agent = useAgentSelectionStore((s) => s.selectedAgentId);
    const [text, setText] = useState(() => context?.draft.read() ?? "");
    return (
      <>
        {emptyState()}
        {context?.messageActions("message")}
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
      </>
    );
  },
}));
vi.mock("@/components/chat/chat-layout", () => ({
  ChatLayout: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./task-execution-details", () => ({
  TaskExecutionDetails: ({
    onOpenDelivery,
    onNodeSelect,
  }: {
    onOpenDelivery: () => void;
    onNodeSelect: (id: string | null) => void;
  }) => (
    <div>
      Delivered answer<button onClick={onOpenDelivery}>Review run details</button>
      <button onClick={() => onNodeSelect(null)}>Clear node selection</button>
      <button onClick={() => onNodeSelect("unknown")}>Unknown node selection</button>
    </div>
  ),
}));
vi.mock("./task-workflow-launcher", () => ({ TaskWorkflowLauncher: () => null }));
vi.mock("./project-native-run-view", () => ({
  ProjectWorkflowGraph: ({ onNodeSelect }: { onNodeSelect: (id: string) => void }) => (
    <button onClick={() => onNodeSelect("review")}>Select process review</button>
  ),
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
  }) => {
    const [note, setNote] = useState("");
    return (
      <section
        aria-label="Native run"
        data-run={runId}
        data-details-only={String(Boolean(detailsOnly))}
        data-selected-node={selectedNodeId}
      >
        A successful workflow
        <textarea
          aria-label="Approval note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <button type="button" onClick={() => onNodeSelect?.("review")}>
          Select graph review
        </button>
      </section>
    );
  },
}));
const project = { id: "project", can_use: true } as Project;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/projects/project?tab=chats&task=task&taskRun=task-run");
  state.writable = true;
  state.assignedAgent = null;
  state.noRuns = false;
  Object.assign(state, {
    loading: false,
    error: null,
    missingData: false,
    projectId: "project",
    noConversation: false,
    noSource: false,
    noDescription: false,
    updatePending: false,
    ensurePending: false,
    updateError: null,
    ensureError: null,
    canRun: false,
    nodeError: null,
    noGraph: false,
    emptyGraph: false,
    blankLabel: false,
    chatError: null,
  });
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
it("keeps the selected workflow node clear in the compact list across panel tabs", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const runs = screen.getByRole("combobox", { name: "Task workflow run" });
  expect(runs).toHaveTextContent("Feedback review");
  expect(runs).not.toHaveTextContent("task-run");
  expect(runs.querySelector('option[value="task-run"]')).toHaveAttribute("title", "task-run");
  const list = screen.getByRole("list", { name: "Workflow nodes" });
  const rows = list.querySelectorAll("li");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("1.Collect evidence");
  expect(rows[1]).toHaveTextContent("2.Review evidence");
  const node = screen.getByRole("button", { name: /Review evidence/ });
  await userEvent.click(node);
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  expect(screen.getByRole("button", { name: /Review evidence/ })).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByRole("button", { name: /Collect evidence/ })).not.toHaveAttribute(
    "aria-current",
  );
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  expect(screen.getByRole("button", { name: /Review evidence/ })).toHaveAttribute(
    "aria-current",
    "step",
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
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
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
  const [reopen] = screen.getAllByRole("button", { name: "Show work panel" });
  if (!reopen) throw new Error("Work panel toggle missing");
  await userEvent.click(reopen);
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
it("returns focus to the mobile work toggle when its sheet opener has unmounted", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const toggle = screen.getByRole("button", { name: "Show work panel" });
  await userEvent.click(toggle);
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  expect(screen.queryByRole("dialog", { name: "Workflow runs" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Native run" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Show work panel"),
  );
  expect(document.activeElement).toBe(toggle);
});
it("keeps the same discussion draft while a graph selection replaces the left node and context", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Unsent review notes");
  await userEvent.click(screen.getByRole("button", { name: /Collect evidence/ }));
  expect(screen.getByText("Viewing node: Collect evidence")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  await userEvent.click(screen.getByRole("button", { name: "Select graph review" }));
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Review evidence/ })).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Unsent review notes");
});
it("opens one native detail surface in the persistent inspector and keeps selection in sync", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  await userEvent.click(screen.getByRole("button", { name: "Review run details" }));
  expect(screen.getAllByRole("region", { name: "Native run" })).toHaveLength(1);
  await userEvent.click(screen.getByRole("button", { name: "Select graph review" }));
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-selected-node",
    "review",
  );
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  expect(screen.getByRole("button", { name: /Review evidence/ })).toHaveAttribute(
    "aria-current",
    "step",
  );
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
});
it("retains one native approval draft across graph, delivery, close and reopen", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const chatDraft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(chatDraft).toBeEnabled());
  await userEvent.type(chatDraft, "Unsent chat");
  const opener = screen.getByRole("button", { name: "View run graph" });
  await userEvent.click(opener);
  const note = screen.getByRole("textbox", { name: "Approval note" });
  await userEvent.type(note, "Unsent approval proposal");
  expect(note).toHaveValue("Unsent approval proposal");
  await userEvent.click(screen.getByRole("tab", { name: "Review run details" }));
  expect(screen.getByRole("textbox", { name: "Approval note" })).toBe(note);
  expect(note).toHaveValue("Unsent approval proposal");
  expect(screen.getAllByRole("region", { name: "Native run" })).toHaveLength(1);
  const nestedEscape = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
  window.addEventListener("keydown", (event) => queueMicrotask(() => event.preventDefault()), {
    once: true,
  });
  window.dispatchEvent(nestedEscape);
  await waitFor(() => expect(nestedEscape.defaultPrevented).toBe(true));
  expect(screen.getByRole("textbox", { name: "Approval note" })).toBe(note);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(opener));
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(chatDraft);
  expect(chatDraft).toHaveValue("Unsent chat");
  await userEvent.click(screen.getByRole("tab", { name: "Delivery" }));
  await userEvent.click(screen.getByRole("button", { name: "Review run details" }));
  expect(screen.getByRole("textbox", { name: "Approval note" })).toBe(note);
  expect(note).toHaveValue("Unsent approval proposal");
  expect(screen.getAllByRole("region", { name: "Native run" })).toHaveLength(1);
});
it("clears native draft only when the selected run changes", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Approval note" }), "Run one note");
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Task workflow run" }),
    "old-run",
  );
  await userEvent.click(screen.getByRole("button", { name: "View run graph" }));
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute("data-run", "old-run");
  expect(screen.getByRole("textbox", { name: "Approval note" })).toHaveValue("");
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

it("expands the live process and selects its actual node without replacing the discussion", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const draft = await screen.findByRole("textbox", { name: "Task draft" });
  await waitFor(() => expect(draft).toBeEnabled());
  await userEvent.type(draft, "Process exploration draft");
  await userEvent.click(screen.getByRole("button", { name: "Show or hide workflow process" }));
  expect(screen.getByRole("region", { name: "Workflow execution process" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Select process review" }));
  expect(screen.getByRole("tab", { name: "Node properties" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Task draft" })).toBe(draft);
  expect(draft).toHaveValue("Process exploration draft");
  await userEvent.click(screen.getByRole("button", { name: "Show or hide workflow process" }));
  expect(
    screen.queryByRole("region", { name: "Workflow execution process" }),
  ).not.toBeInTheDocument();
  expect(draft).toHaveValue("Process exploration draft");
});

it("moves the compact inspector tabs with arrow keys and restores the first tab with Home", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const tab = screen.getByRole("tab", { name: "Workflow runs" });
  tab.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Node properties" })).toHaveFocus();
  expect(screen.getByRole("tab", { name: "Node properties" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await userEvent.keyboard("{End}");
  expect(screen.getByRole("tab", { name: "Execution tracking" })).toHaveFocus();
  await userEvent.keyboard("{Home}");
  expect(tab).toHaveFocus();
});

it("keeps loading and authorization refusals separate from an empty task and retries failed reads", async () => {
  state.loading = true;
  const view = render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
  expect(screen.queryByText("Original task")).not.toBeInTheDocument();
  state.loading = false;
  state.error = new Error("Workspace unavailable");
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByText("Workspace unavailable")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(state.refetch).toHaveBeenCalledOnce();
  state.error = null;
  state.missingData = true;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.queryByRole("textbox", { name: "Task draft" })).not.toBeInTheDocument();
  state.missingData = false;
  state.projectId = "foreign";
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.queryByText("Original task")).not.toBeInTheDocument();
  expect(state.ensure).not.toHaveBeenCalled();
});
it("requires explicit authority to begin a missing discussion and exposes admission and update failures", async () => {
  state.noConversation = true;
  state.ensureError = new Error("Conversation creation unavailable");
  state.updateError = new Error("Status update unavailable");
  const back = vi.fn();
  const view = render(<ProjectTaskWorkspace project={project} taskId="task" onBack={back} />);
  expect(screen.getByText("Conversation creation unavailable")).toBeInTheDocument();
  expect(screen.getByText("Status update unavailable")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Start working" }));
  expect(state.ensure).toHaveBeenCalledOnce();
  state.ensurePending = true;
  state.updatePending = true;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={back} />);
  expect(screen.getByRole("button", { name: "Start working" })).toBeDisabled();
  expect(screen.getByRole("combobox", { name: "Task status" })).toBeDisabled();
  state.writable = false;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={back} />);
  expect(screen.queryByRole("button", { name: "Start working" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Back to tasks" }));
  expect(back).toHaveBeenCalledOnce();
});
it("keeps task discussion and task edits read-only without project use permission", async () => {
  const view = render(
    <ProjectTaskWorkspace
      project={{ ...project, can_use: false }}
      taskId="task"
      onBack={vi.fn()}
    />,
  );
  expect(await screen.findByRole("textbox", { name: "Task draft" })).toBeDisabled();
  state.noConversation = true;
  view.rerender(
    <ProjectTaskWorkspace
      project={{ ...project, can_use: false }}
      taskId="task"
      onBack={vi.fn()}
    />,
  );
  expect(screen.queryByRole("button", { name: "Start working" })).not.toBeInTheDocument();
  expect(state.ensure).not.toHaveBeenCalled();
});
it("recovers a failed isolated conversation selection without changing the global conversation", async () => {
  state.chatError = "Task discussion unavailable";
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(await screen.findByText("Task discussion unavailable")).toBeInTheDocument();
  state.chatError = null;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByRole("textbox", { name: "Task draft" })).toBeEnabled();
  expect(
    screen.getByText("Discuss this task here. The conversation stays in this project."),
  ).toBeInTheDocument();
  expect(useConversationStore.getState().currentConversationId).toBe("global-chat");
});
it("retries process and node reads, distinguishes pending and empty graphs, and restores live nodes", async () => {
  state.nodeError = new Error("Node history unavailable");
  const view = render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Show or hide workflow process" }));
  for (const retry of screen.getAllByRole("button", { name: "Retry" }))
    await userEvent.click(retry);
  expect(state.nodeRefetch).toHaveBeenCalledTimes(2);
  state.nodeError = null;
  state.noGraph = true;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.queryByRole("list", { name: "Workflow nodes" })).not.toBeInTheDocument();
  state.noGraph = false;
  state.emptyGraph = true;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  expect(screen.getByText("Select a node to inspect")).toBeInTheDocument();
  state.emptyGraph = false;
  state.blankLabel = true;
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /^2.output/ }));
  expect(screen.getByText("Viewing node: output")).toBeInTheDocument();
});
it("clears selected context through detail controls and returns from a mobile delivery inspector", async () => {
  state.canRun = true;
  state.noSource = true;
  state.noDescription = true;
  const view = render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: /Review evidence/ }));
  await userEvent.click(screen.getByRole("button", { name: "Clear node selection" }));
  expect(screen.queryByText(/Viewing node:/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Unknown node selection" }));
  expect(screen.queryByText(/Viewing node:/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Show work panel" }));
  await userEvent.click(screen.getByRole("button", { name: "Clear node selection" }));
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  await userEvent.click(screen.getByRole("button", { name: /Review evidence/ }));
  await userEvent.click(screen.getByRole("button", { name: "Review run details" }));
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-details-only",
    "true",
  );
  await userEvent.click(screen.getByRole("tab", { name: "View run graph" }));
  await userEvent.keyboard("x");
  expect(screen.getByRole("region", { name: "Native run" })).toHaveAttribute(
    "data-details-only",
    "false",
  );
  await userEvent.click(screen.getByRole("button", { name: "Working conversation" }));
  view.rerender(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "More task actions" }));
  expect(
    screen.queryByRole("menuitem", { name: "View source discussion" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Task requirement")).not.toBeInTheDocument();
});
it("wraps inspector keyboard tabs to the left and leaves unrelated keys untouched", async () => {
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  const first = screen.getByRole("tab", { name: "Workflow runs" });
  first.focus();
  await userEvent.keyboard("{ArrowLeft}");
  expect(screen.getByRole("tab", { name: "Execution tracking" })).toHaveFocus();
  await userEvent.keyboard("a");
  expect(screen.getByRole("tab", { name: "Execution tracking" })).toHaveFocus();
});

it("opens the narrow work sheet when a process node is selected and drops stale context on run change", async () => {
  const mediaBase = window.matchMedia("(max-width: 1279px)");
  const media = vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...mediaBase,
    media: query,
    matches: query === "(max-width: 1279px)",
  }));
  render(<ProjectTaskWorkspace project={project} taskId="task" onBack={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Show or hide workflow process" }));
  await userEvent.click(screen.getByRole("button", { name: "Select process review" }));
  expect(screen.getByRole("dialog", { name: "Node properties" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByText("Viewing node: Review evidence")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("tab", { name: "Workflow runs" }));
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Task workflow run" }),
    "old-run",
  );
  expect(screen.queryByText(/Viewing node:/)).not.toBeInTheDocument();
  media.mockRestore();
});
