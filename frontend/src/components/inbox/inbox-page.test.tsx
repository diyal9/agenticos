import type { ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { InboxPage } from "./inbox-page";
import { EmployeeWorkbench } from "@/components/dashboard/employee-workbench";
import { ProjectSignoffs } from "./project-signoffs";
import type { ToolApproval } from "@/types/runs";
import type { Suggestion } from "@/lib/suggestions-api";
import type { WaitingChatQuestion } from "@/lib/chat-questions-api";
import type { useProjectSignoffs } from "@/hooks/use-project-flow";
import { pendingSignoffs } from "@/lib/project-flow-items";
import { trackingProject } from "@/test-utils/project-tracking";
import { Perm } from "@/types/permissions";

/**
 * The inbox (#2301): what waits, narrowed by where it came from, and what was
 * already answered - with a declined one brought back.
 */

const state = vi.hoisted(() => ({
  open: [] as Suggestion[],
  loading: false,
  error: null as Error | null,
  refetch: vi.fn(),
  history: [] as Suggestion[],
  restore: vi.fn(),
  shown: [] as Suggestion[],
  filter: null as string | null,
  push: vi.fn(),
  canViewProjects: false,
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({
    can: (permission: string) => permission === Perm.projectsView && state.canViewProjects,
  }),
}));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const decideTool = vi.hoisted(() => vi.fn());
const decideStep = vi.hoisted(() => vi.fn());

vi.mock("@/components/workflows/employee-workflow-activity", () => ({
  EmployeeWorkflowActivity: () => null,
}));

const signoffs = vi.hoisted(() => ({
  items: [] as ReturnType<typeof useProjectSignoffs>["items"],
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({ projects: [], isLoading: false }),
}));
vi.mock("@/hooks/use-project-flow", () => ({
  useRecentProjectFlows: () => [],
  useProjectSignoffs: (enabled: boolean) => ({
    items: enabled ? signoffs.items : [],
    isLoading: false,
    error: null,
  }),
}));

it("links an assigned project sign-off to the exact playable version", () => {
  const playable = {
    id: "playable-older",
    kind: "playable",
    version: "V3",
    summary: null,
    legacy_whole_node: false,
    source_message_id: null,
    reference_url: null,
    external_task_id: null,
    input_versions: {},
    created_at: "2026-12-06T09:00:00Z",
    decisions: [],
  };
  signoffs.items = [
    {
      project: { ...trackingProject, id: "game-a", name: "Ball Duel" },
      node: {
        id: "n1",
        key: "prototype",
        revision: 1,
        required_inputs: [],
        conversation_id: null,
        required_outputs: ["playable"],
        deliverables: [playable],
      },
      item: playable,
    },
  ];
  const { unmount } = render(<InboxPage />);
  expect(screen.queryByRole("link", { name: /Ball Duel/ })).toBeNull();
  unmount();
  state.canViewProjects = true;
  render(<InboxPage />);
  expect(screen.getByRole("link", { name: /Ball Duel · V3/ })).toHaveAttribute(
    "href",
    "/projects/game-a?tab=production&node=prototype&version=playable-older",
  );
});

it("uses the same action and signed run on the device owner's home and inbox", () => {
  state.canViewProjects = true;
  signoffs.items = [
    {
      project: trackingProject,
      node: {
        id: "device",
        key: "device",
        required_outputs: ["device_report"],
        required_inputs: ["production"],
        deliverables: [],
        conversation_id: null,
        revision: 1,
      },
      item: {
        id: "run-24",
        kind: "build",
        version: "Web-123456789abc-00000024",
        created_at: "2026-12-07",
        legacy_whole_node: false,
      },
    },
  ];
  const home = render(<EmployeeWorkbench />);
  expect(
    screen.getByRole("link", { name: /Take over device testing.*Launch.*Web-00000024/ }),
  ).toHaveAttribute("href", "/projects/launch?tab=production&node=device&build=run-24");
  expect(screen.getByText(/Signed Web build · Web-00000024/)).toBeVisible();
  home.unmount();
  render(
    <ProjectSignoffs
      queue={{ items: signoffs.items, error: false, isLoading: false, refetch: vi.fn() }}
    />,
  );
  expect(
    screen.getByRole("link", { name: /Take over device testing.*Launch.*Web-00000024/ }),
  ).toHaveAttribute("href", "/projects/launch?tab=production&node=device&build=run-24");
});

it("opens the pending Workbench build directly rather than a generic milestone", () => {
  const project = {
    ...trackingProject,
    id: "project-a",
    name: "Ball Duel",
    owner_user_id: "owner",
  };
  const node = {
    id: "production",
    key: "production",
    revision: 1,
    required_inputs: [],
    conversation_id: null,
    required_outputs: ["handoff", "work_order", "build"],
    deliverables: [],
    pending_build: {
      execution_id: "agenticos-release-2",
      version: "Web-abcd-1234",
      build_sha256: "a".repeat(64),
      created_at: "2026-12-07T01:00:00Z",
    },
  };
  expect(pendingSignoffs([node], "another-user", "owner")).toEqual([]);
  state.canViewProjects = true;
  signoffs.items = pendingSignoffs([node], "owner", "owner").map((entry) => ({
    ...entry,
    project,
  }));
  render(<InboxPage />);
  expect(
    screen.getByRole("link", { name: /Ball Duel · Sign off on Web build.*Web-abcd-1234/ }),
  ).toHaveAttribute(
    "href",
    "/projects/project-a?tab=production&node=production&build=agenticos-release-2",
  );
});

vi.mock("@/hooks/use-suggestions", () => ({
  useSuggestions: () => ({
    suggestions: state.open,
    isLoading: state.loading,
    error: state.error,
    refetch: state.refetch,
  }),
  useSuggestionHistory: () => ({
    history: state.history,
    restore: state.restore,
    isLoading: state.loading,
    error: state.error,
    refetch: state.refetch,
  }),
}));
const pending = vi.hoisted(() => ({
  tools: [] as Pick<
    ToolApproval,
    | "id"
    | "tool_id"
    | "agent_name"
    | "tool_args"
    | "capability_tool_id"
    | "context"
    | "content_hidden"
  >[],
  steps: [] as { id: string; title: string; workflow_name: string }[],
  count: 0,
  decidesAll: true,
  isLoading: false,
  error: null as Error | null,
  refetch: vi.fn(),
}));
vi.mock("@/hooks/use-pending-approvals", () => ({
  usePendingApprovals: () => ({
    ...pending,
    tools: pending.tools.map((tool) => ({
      agent_id: "agent-1",
      run_id: "run-1",
      subagent_name: null,
      subagent_agent_id: null,
      ...tool,
    })),
    steps: pending.steps.map((step) => ({
      workflow_id: "workflow-1",
      workflow_run_id: "workflow-run-1",
      details: null,
      created_at: "2026-10-23T06:00:00Z",
      expires_at: null,
      approver_user_ids: [],
      proposal: null,
      choices: [],
      ...step,
    })),
  }),
}));
vi.mock("@/hooks/use-runs", () => ({
  useDecideApproval: () => ({ mutate: decideTool, isPending: false }),
}));
vi.mock("@/hooks/use-workflow-approvals", () => ({
  useDecideWorkflowApproval: () => ({ mutate: decideStep, isPending: false }),
}));
vi.mock("@/components/dashboard/agent-face", () => ({ AgentFace: () => null }));
vi.mock("@/components/runs/approval-delegate", () => ({ ApprovalDelegate: () => null }));
const questions = vi.hoisted(() => ({
  items: [] as WaitingChatQuestion[],
  count: 0,
  error: null as Error | null,
  isLoading: false,
  hasNextPage: false,
  isFetching: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
}));
vi.mock("@/hooks/use-waiting-chat-questions", () => ({ useWaitingChatQuestions: () => questions }));
vi.mock("@/components/assistant/your-suggestions", () => ({
  YourSuggestions: () => <section aria-label="Personal suggestion preferences" />,
}));
vi.mock("./suggestion-rows", () => ({
  SuggestionRows: ({ items }: { items: Suggestion[] }) => {
    state.shown = items;
    return <div data-testid="rows" />;
  },
}));
vi.mock("@/hooks", () => ({
  useMcpCatalog: () => ({ servers: [] }),
  usePermissions: () => ({ can: () => state.canViewProjects }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.filter ? { filter: state.filter } : {}),
  useRouter: () => ({ push: state.push }),
  usePathname: () => "/inbox",
}));
vi.mock("@/components/dashboard/page-header", () => ({
  PageHeader: ({ title, actions }: { title: string; actions?: ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
    </header>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

function item(id: string, overrides: Partial<Suggestion> = {}): Suggestion {
  return {
    id,
    kind: "routine",
    status: "open",
    title: `Title ${id}`,
    detail: null,
    payload: {},
    created_at: "2026-10-23T06:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  signoffs.items = [];
  state.canViewProjects = false;
  pending.tools = [];
  pending.steps = [];
  pending.count = 0;
  pending.decidesAll = true;
  pending.isLoading = false;
  pending.error = null;
  pending.refetch.mockReset();
  questions.items = [];
  questions.count = 0;
  questions.error = null;
  questions.isLoading = false;
  questions.hasNextPage = false;
  questions.isFetching = false;
  questions.fetchNextPage.mockReset();
  questions.refetch.mockReset();
  state.open = [];
  state.loading = false;
  state.error = null;
  state.refetch.mockReset();
  state.history = [];
  state.shown = [];
  state.filter = null;
  state.push.mockReset();
  state.restore.mockReset().mockResolvedValue(undefined);
  toastSuccess.mockReset();
  toastError.mockReset();
  decideTool.mockReset();
  decideStep.mockReset();
});

describe("parked chat questions", () => {
  beforeEach(() => {
    questions.items = [
      {
        run_id: "run-1",
        conversation_id: "chat-1",
        conversation_title: "Delivery",
        agent_name: "Support",
        expires_at: "2026-11-22T12:00:00Z",
      },
      {
        run_id: "run-2",
        conversation_id: "chat-2",
        conversation_title: null,
        agent_name: "Clerk",
        expires_at: "2026-11-22T13:00:00Z",
      },
    ];
    questions.count = 3;
  });

  it.each([null, "urgent"])(
    "links to the saved question and counts the full list (%s)",
    (filter) => {
      state.filter = filter;
      render(<InboxPage />);
      expect(screen.getByRole("heading", { name: "Questions waiting for you" })).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open chat: Delivery, question from Support" }),
      ).toHaveAttribute("href", "/chat?id=chat-1&question=chat-1%3Arun-1");
      expect(screen.getByRole("link", { name: /Open chat: Untitled chat/ })).toBeVisible();
      expect(screen.getByLabelText("3 waiting")).toBeVisible();
      expect(screen.queryByRole("button", { name: /answer/i })).not.toBeInTheDocument();
    },
  );

  it("does not show parked questions under the routine-results filter", () => {
    state.filter = "watches";
    render(<InboxPage />);
    expect(screen.queryByRole("heading", { name: "Questions waiting for you" })).toBeNull();
  });

  it("keeps questions visible when suggestions fail and can fetch more", async () => {
    state.error = new Error("suggestions unavailable");
    questions.hasNextPage = true;
    render(<InboxPage />);
    expect(screen.getByText("Delivery")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Show more questions" }));
    expect(questions.fetchNextPage).toHaveBeenCalledOnce();
  });

  it("distinguishes failure from having nothing to answer", async () => {
    questions.items = [];
    questions.error = new Error("questions unavailable");
    render(<InboxPage />);
    expect(screen.queryByText("Nothing waits here")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(questions.refetch).toHaveBeenCalledOnce();
  });

  it("waits for questions before saying nothing waits", () => {
    questions.items = [];
    questions.isLoading = true;
    render(<InboxPage />);
    expect(screen.queryByText("Nothing waits here")).toBeNull();
    expect(screen.queryByLabelText("3 waiting")).toBeNull();
  });
});

describe("InboxPage", () => {
  it("filters the phone inbox through its accessible picker", async () => {
    const media = vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: true,
      media: "(max-width: 767px)",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    });
    onTestFinished(() => media.mockRestore());
    const urgent = item("u", { urgent: true });
    state.open = [urgent, item("normal")];
    render(<InboxPage />);

    const filter = screen.getByRole("combobox", { name: "Show" });
    await userEvent.click(filter);
    await userEvent.click(screen.getByRole("option", { name: "Urgent" }));
    expect(filter).toHaveTextContent("Urgent");
    expect(state.shown).toEqual([urgent]);
  });

  it("narrows what waits to the urgent, the watches' or the suggestions", async () => {
    const finding = item("f", { kind: "finding" });
    const urgent = item("u", { kind: "finding", urgent: true });
    const routine = item("r");
    state.open = [finding, urgent, routine];
    render(<InboxPage />);

    expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument();
    expect(screen.getByLabelText("3 waiting")).toBeInTheDocument();
    expect(state.shown).toEqual([finding, urgent, routine]);
    await chooseFilter("Urgent");
    expect(state.shown).toEqual([urgent]);
    await chooseFilter("Routine results");
    expect(state.shown).toEqual([finding, urgent]);
    await chooseFilter("Suggestions");
    expect(state.shown).toEqual([routine]);
    await chooseFilter("All");
    expect(state.shown).toEqual([finding, urgent, routine]);
  });

  it("keeps personal context proposals out of routine results", async () => {
    const personal = item("personal", { kind: "personal", payload: { personal_context: true } });
    const routine = item("routine", { kind: "finding" });
    state.open = [personal, routine];
    render(<InboxPage />);
    await chooseFilter("Routine results");
    expect(state.shown).toEqual([routine]);
    await chooseFilter("Suggestions");
    expect(state.shown).toEqual([personal]);
  });

  it("says nothing waits, and sends the person to set up a watch", async () => {
    render(<InboxPage />);
    expect(screen.getByText("Nothing waits here")).toBeInTheDocument();
    expect(screen.queryByText("Nothing waiting")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Set up a routine" }));
    expect(state.push).toHaveBeenCalledWith("/routines");

    // Nothing urgent is not a reason to set up a watch.
    await chooseFilter("Urgent");
    expect(screen.queryByRole("button", { name: "Set up a routine" })).toBeNull();
  });

  it("opens already narrowed to what a link asked for, and ignores what it does not know", () => {
    state.open = [item("f", { kind: "finding" }), item("r")];
    state.filter = "watches";
    const { unmount } = render(<InboxPage />);
    expect(screen.getByRole("tab", { name: "Routine results" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(state.shown.map((each) => each.id)).toEqual(["f"]);
    unmount();

    state.filter = "spam";
    render(<InboxPage />);
    expect(screen.getByRole("tab", { name: /^All/ })).toHaveAttribute("aria-selected", "true");
  });

  it("lists what was answered and brings a declined one back", async () => {
    state.history = [
      item("open"),
      item("took", { status: "accepted", detail: "Saved" }),
      item("no", { status: "dismissed" }),
    ];
    render(<InboxPage />);
    await chooseFilter("Done");

    expect(screen.queryByText("Title open")).toBeNull();
    expect(screen.getByText("Saved")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    expect(state.restore).toHaveBeenCalledWith("no");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
  });

  it("toasts a restore the server refused, and says when nothing was answered", async () => {
    state.history = [item("no", { status: "dismissed" })];
    state.restore.mockRejectedValue(new Error("Server down"));
    const { unmount } = render(<InboxPage />);
    await chooseFilter("Done");
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    unmount();

    state.history = [];
    render(<InboxPage />);
    await chooseFilter("Done");
    expect(screen.getByText("Nothing answered yet")).toBeInTheDocument();
  });
});

it("does not announce an empty inbox while its data is still loading", () => {
  state.loading = true;
  render(<InboxPage />);
  expect(screen.queryByText("Nothing waits here")).not.toBeInTheDocument();
  expect(screen.queryByText("Nothing waiting")).not.toBeInTheDocument();
});

it("shows a retry for a failed read instead of claiming nothing waits", async () => {
  state.error = new Error("offline");
  render(<InboxPage />);
  expect(screen.queryByText("Nothing waits here")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByText("offline")).toBeVisible();
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("applies a watch-filter link while the inbox is already open", () => {
  const finding = item("finding", { kind: "finding" });
  state.open = [finding, item("routine")];
  const { rerender } = render(<InboxPage />);
  state.filter = "watches";
  rerender(<InboxPage />);
  expect(state.shown).toEqual([finding]);
});

it("lets the person retry a failed Done history read", async () => {
  state.error = new Error("offline");
  render(<InboxPage />);
  await chooseFilter("Done");
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByText("offline")).toBeVisible();
  expect(state.refetch).toHaveBeenCalledOnce();
});

it("keeps Done history in a loading state until its read finishes", () => {
  state.filter = "done";
  state.loading = true;
  const { rerender } = render(<InboxPage />);
  expect(screen.queryByText("Nothing answered yet")).not.toBeInTheDocument();
  state.loading = false;
  state.history = [item("done", { status: "accepted" })];
  rerender(<InboxPage />);
  expect(screen.getByText("Title done")).toBeInTheDocument();
});

async function chooseFilter(name: string) {
  await userEvent.click(screen.getByRole("tab", { name: new RegExp(`^${name}`) }));
}

it("draws the filters as the page's tabs, not as controls inside the card", async () => {
  render(<InboxPage />);
  expect(screen.getByRole("tablist", { name: "Show" })).toBeInTheDocument();
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  await chooseFilter("Urgent");
  expect(screen.getByRole("tab", { name: "Urgent" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveAttribute(
    "id",
    screen.getByRole("tab", { name: "Urgent" }).getAttribute("aria-controls"),
  );
});

describe("approvals waiting on the reader", () => {
  beforeEach(() => {
    pending.steps = [{ id: "s1", title: "Send the refund?", workflow_name: "Refunds" }];
    pending.tools = [
      {
        id: "t1",
        tool_id: "send_email",
        agent_name: "Support",
        tool_args: { subject: "Confirm the delivery date" },
      },
      { id: "t2", tool_id: "create_lead", agent_name: null, tool_args: {} },
    ];
    pending.count = 2;
  });

  it("leads the inbox, counted with everything else, and leads to the approvals queue", () => {
    render(<InboxPage />);

    const section = screen.getByRole("region", { name: "Approval requests" });
    expect(section).toHaveTextContent("Send the refund?");
    expect(section).toHaveTextContent("Refunds");
    expect(section).toHaveTextContent("Confirm the delivery date");
    expect(section).toHaveTextContent(/Support wants to send email/i);
    expect(section).not.toHaveTextContent("send_email");
    expect(section).toHaveTextContent(/create lead/i);
    // Fills the page from md up; a phone scrolls the page, not the card.
    expect(section.closest("[data-list-layout]")).toHaveClass("md:flex-1");
    // A call whose agent the queue could not name still says where it came from.
    expect(section).toHaveTextContent("An agent");
    expect(screen.getByRole("link", { name: "Open approvals" })).toHaveAttribute(
      "href",
      "/runs?tab=approvals",
    );
    expect(screen.getByLabelText("2 waiting")).toBeInTheDocument();
    // Something waits, so the inbox does not say nothing does.
    expect(screen.queryByText("Nothing waits here")).toBeNull();
  });

  it("uses the stable action context and does not preview hidden arguments", () => {
    pending.tools = [
      {
        id: "t1",
        tool_id: "renamed_write",
        capability_tool_id: "create_record",
        context: { table: "Delivery exceptions" },
        tool_args: { title: "Express shipping" },
      },
      {
        id: "t2",
        tool_id: "share_memory",
        tool_args: {},
        content_hidden: true,
      },
    ];
    render(<InboxPage />);
    const section = screen.getByRole("region", { name: "Approval requests" });
    expect(section).toHaveTextContent("Delivery exceptions");
    expect(section).not.toHaveTextContent("Private run content");
  });

  it("lets a person who decides nothing else answer their own call where it waits", async () => {
    pending.decidesAll = false;
    pending.steps = [];
    pending.count = 1;
    render(<InboxPage />);

    const section = screen.getByRole("region", { name: "Approval requests" });
    expect(screen.queryByRole("link", { name: "Open approvals" })).toBeNull();
    const [own] = section.querySelectorAll("li");
    expect(within(own as HTMLElement).queryByRole("button", { name: "Open the run" })).toBeNull();
    await userEvent.click(within(own as HTMLElement).getByRole("button", { name: "Reject" }));
    expect(decideTool).toHaveBeenCalledWith({ id: "t1", approved: false });
  });

  it("decides requests through the same actions as the approvals queue", async () => {
    render(<InboxPage />);
    const [step, tool] = screen
      .getByRole("region", { name: "Approval requests" })
      .querySelectorAll("li");
    expect(step).toBeDefined();
    expect(tool).toBeDefined();
    await userEvent.click(within(step as HTMLElement).getByRole("button", { name: "Approve" }));
    await userEvent.click(within(tool as HTMLElement).getByRole("button", { name: "Reject" }));
    await userEvent.click(
      within(tool as HTMLElement).getByRole("button", { name: "Open the run" }),
    );

    expect(decideStep).toHaveBeenCalledWith({
      id: "s1",
      approved: true,
      final: undefined,
      choice: undefined,
    });
    expect(decideTool).toHaveBeenCalledWith({ id: "t1", approved: false });
    expect(state.push).toHaveBeenCalledWith("/runs?tab=approvals&run=run-1");
  });

  it("leads approvals with the action and keeps request JSON behind Details", () => {
    pending.tools = [
      {
        id: "crm",
        tool_id: "hubspot_search-crm-objects",
        agent_name: "Sales bro",
        tool_args: {
          request: JSON.stringify({ filterGroups: [{ filters: [{ value: "Oasis*" }] }] }),
        },
      },
      {
        id: "record",
        tool_id: "agenticos_update_record",
        tool_args: { record_id: "ed7b79b6-02bf-4303-a08c-9b95e37af56f" },
      },
    ];
    render(<InboxPage />);
    const section = screen.getByRole("region", { name: "Approval requests" });
    expect(section).toHaveTextContent("Oasis*");
    expect(section).toHaveTextContent("Sales bro");
    expect(section).not.toHaveTextContent("filterGroups");
    expect(section).toHaveTextContent("ed7b79b6-02bf-4303-a08c-9b95e37af56f");
    expect(section.querySelector("li .font-medium")).not.toHaveTextContent("Oasis*");
  });

  it("keeps the preview bounded and leaves every request reachable in the queue", () => {
    pending.steps = Array.from({ length: 7 }, (_, index) => ({
      id: `s${index}`,
      title: `Decision ${index}`,
      workflow_name: "Deliveries",
    }));
    pending.tools = [];
    pending.count = 7;
    render(<InboxPage />);
    const section = screen.getByRole("region", { name: "Approval requests" });
    expect(section.querySelectorAll("li")).toHaveLength(5);
    expect(screen.queryByText("Decision 5")).toBeNull();
    expect(screen.getByRole("link", { name: "Open approvals" })).toHaveAttribute(
      "href",
      "/runs?tab=approvals",
    );
    expect(screen.getByLabelText("7 waiting")).toBeInTheDocument();
  });

  it("stays among the urgent items and out of routine results", () => {
    state.filter = "urgent";
    const { unmount } = render(<InboxPage />);
    expect(screen.getByRole("region", { name: "Approval requests" })).toBeInTheDocument();
    unmount();

    state.filter = "watches";
    render(<InboxPage />);
    expect(screen.queryByRole("region", { name: "Approval requests" })).toBeNull();
    expect(screen.getByText("Nothing waits here")).toBeInTheDocument();
  });

  it("claims no count and no empty inbox while the approvals are still read", () => {
    pending.isLoading = true;
    render(<InboxPage />);
    expect(screen.queryByText("Nothing waits here")).toBeNull();
    expect(screen.queryByText(/waiting/)).toBeNull();
    expect(screen.queryByRole("region", { name: "Approval requests" })).toBeNull();
  });

  it("offers a retry of both reads when the approvals could not be read", async () => {
    pending.error = new Error("offline");
    render(<InboxPage />);
    expect(screen.queryByText("Nothing waits here")).toBeNull();
    expect(screen.queryByRole("region", { name: "Approval requests" })).toBeNull();
    expect(screen.queryByLabelText(/waiting/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(pending.refetch).toHaveBeenCalledOnce();
    expect(state.refetch).toHaveBeenCalledOnce();
  });

  it("shows nothing of the kind to a reader nothing waits on", () => {
    pending.steps = [];
    pending.tools = [];
    pending.count = 0;
    render(<InboxPage />);
    expect(screen.queryByRole("region", { name: "Approval requests" })).toBeNull();
    expect(screen.getByText("Nothing waits here")).toBeInTheDocument();
  });
});

it("opens personal delivery preferences from Inbox without a second history view", async () => {
  render(<InboxPage />);
  await userEvent.click(screen.getByRole("button", { name: "Inbox preferences" }));
  expect(screen.getByRole("dialog", { name: "Inbox preferences" })).toBeVisible();
  expect(screen.getByRole("region", { name: "Personal suggestion preferences" })).toBeVisible();
});
