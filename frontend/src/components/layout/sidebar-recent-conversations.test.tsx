import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Link from "next/link";
import { beforeEach, expect, it, vi } from "vitest";
import { useChatListPreferencesStore } from "@/stores/chat-sidebar-store";
import type { Conversation } from "@/types";

import { SidebarRecentConversations } from "./sidebar-recent-conversations";

function ChatSection(props: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <SidebarRecentConversations {...props}>
      <Link href="/chat">Chat</Link>
    </SidebarRecentConversations>
  );
}

const state = vi.hoisted(() => ({
  pathname: "/dashboard",
  search: "id=ordinary-1",
  tenant: "org-a",
  userId: "user-a",
  ordinary: [] as Conversation[],
  shared: [] as Conversation[],
  moreAvailable: false,
  push: vi.fn(),
  select: vi.fn(),
  fetchMore: vi.fn(),
  listQueries: vi.fn(),
  filters: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock("@/hooks/use-organizations", () => ({ useTenantId: () => state.tenant }));
vi.mock("@/stores/auth-store", () => ({
  useAuthStore: (select: (state: { user: { id: string } }) => string) =>
    select({ user: { id: state.userId } }),
}));
vi.mock("@/hooks/use-console-router", () => ({ useConsoleRouter: () => ({ push: state.push }) }));
vi.mock("@/hooks/use-conversations", () => ({
  useConversations: (query: { projectScope: string }, enabled: boolean) => {
    state.listQueries(query.projectScope, enabled);
    const rows = state.ordinary;
    return {
      conversations: rows,
      total: rows.length,
      hasMore: state.moreAvailable,
      listLoading: false,
      listError: false,
      retryList: vi.fn(),
      currentConversationId: null,
      selectConversation: state.select,
      fetchMoreConversations: state.fetchMore,
      deleteConversation: vi.fn(),
      archiveConversation: vi.fn(),
      unarchiveConversation: vi.fn(),
      setFavourite: vi.fn(),
      renameConversation: vi.fn(),
      startNewChat: vi.fn(),
    };
  },
}));
vi.mock("@/hooks/use-conversation-shares", () => ({
  useSharedConversations: () => ({ items: state.shared, failed: false, retry: vi.fn() }),
  useLeaveSharedConversation: () => vi.fn(),
}));
vi.mock("@/components/chat/conversation-filters", () => ({
  DEFAULT_SORT: "updated_at:desc",
  splitSort: () => ({ sortBy: "updated_at", sortDir: "desc" }),
  ConversationFilters: (props: {
    onViewChange: (value: "active" | "archived") => void;
    onSortChange: (value: "title:asc") => void;
  }) => {
    state.filters(props);
    return <button onClick={() => props.onViewChange("archived")}>Chat list options</button>;
  },
}));
vi.mock("@/components/chat/conversation-sidebar", () => ({
  ConversationList: ({
    conversations,
    shared,
    onSelect,
    embedded,
    flat,
    preserveOrder,
  }: {
    conversations: Array<{ id: string; title: string }>;
    shared: Array<{ id: string; title: string }>;
    onSelect: (id: string) => void;
    embedded: boolean;
    flat: boolean;
    preserveOrder: boolean;
  }) => (
    <div
      data-testid="history-rows"
      data-embedded={embedded}
      data-flat={flat}
      data-preserve-order={preserveOrder}
    >
      {[...new Map([...conversations, ...shared].map((row) => [row.id, row])).values()].map(
        (row) => (
          <button key={row.id} onClick={() => onSelect(row.id)}>
            {row.title}
          </button>
        ),
      )}
    </div>
  ),
}));

const row = (id: string, title: string, project_id: string | null, n: number) => ({
  id,
  title,
  project_id,
  is_archived: false,
  created_at: `2026-12-08T00:${String(n).padStart(2, "0")}:00Z`,
  updated_at: `2026-12-08T00:${String(n).padStart(2, "0")}:00Z`,
});

beforeEach(() => {
  state.pathname = "/dashboard";
  state.search = "id=ordinary-1";
  state.tenant = "org-a";
  state.userId = "user-a";
  state.ordinary = [];
  state.shared = [];
  state.moreAvailable = false;
  useChatListPreferencesStore.setState({ historyCollapsedByUser: {} });
  vi.clearAllMocks();
});

it("shows eight ordinary and shared rows, but keeps every project thread outside the Chat section", () => {
  state.ordinary = Array.from({ length: 8 }, (_, n) =>
    row(`ordinary-${n}`, `Ordinary ${n}`, null, n + 8),
  );
  state.shared = Array.from({ length: 8 }, (_, n) =>
    row(`shared-${n}`, `Shared ${n}`, null, n + 16),
  );
  state.ordinary.push(row("project-only", "Project thread", "project-1", 25));
  state.shared.push(row("project-shared", "Shared project thread", "project-1", 26));
  render(<ChatSection collapsed={false} />);
  expect(screen.getByTestId("history-rows")).toHaveAttribute("data-embedded", "true");
  expect(screen.getByTestId("history-rows").querySelectorAll("button")).toHaveLength(8);
  expect(state.listQueries).toHaveBeenCalledWith("exclude", true);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(screen.getByTestId("history-rows").querySelectorAll("button")).toHaveLength(16);
  expect(screen.queryByText("Project thread")).not.toBeInTheDocument();
  expect(screen.queryByText("Shared project thread")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Chat list options" }));
  expect(state.listQueries.mock.lastCall).toEqual(["exclude", true]);
  expect(screen.queryByText("Project thread")).not.toBeInTheDocument();
});

it("navigates from another page without selecting or changing that page's query", () => {
  state.ordinary = [row("ordinary-1", "Quick question", null, 1)];
  const onNavigate = vi.fn();
  render(<ChatSection collapsed={false} onNavigate={onNavigate} />);
  fireEvent.click(screen.getByRole("button", { name: "Quick question" }));
  expect(state.push).toHaveBeenCalledWith("/chat?id=ordinary-1");
  expect(state.select).not.toHaveBeenCalled();
  expect(onNavigate).toHaveBeenCalledOnce();
});

it("selects in place on the chat page and resets its preview when the tenant changes", () => {
  state.pathname = "/chat";
  state.ordinary = Array.from({ length: 18 }, (_, n) =>
    row(`ordinary-${n}`, `Ordinary ${n}`, null, n),
  );
  const view = render(<ChatSection collapsed={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Ordinary 17" }));
  expect(state.select).toHaveBeenCalledWith("ordinary-17");
  expect(state.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(screen.getByTestId("history-rows").querySelectorAll("button")).toHaveLength(16);
  state.tenant = "org-b";
  view.rerender(<ChatSection collapsed={false} />);
  expect(screen.getByTestId("history-rows").querySelectorAll("button")).toHaveLength(8);
});

it("keeps full history accessible when the main sidebar folds", () => {
  render(<ChatSection collapsed />);
  expect(screen.queryByTestId("history-rows")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Search chats" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "All chat history" })).toHaveAttribute(
    "href",
    "/chat?history=1",
  );
  expect(state.listQueries).toHaveBeenCalledWith("exclude", false);
});

it("hides the rows and tools when the chat navigation is folded", () => {
  state.ordinary = [row("ordinary-1", "Quick question", null, 1)];
  render(<ChatSection collapsed={false} />);
  const disclosure = screen.getByRole("button", { name: "Chat" });
  const header = within(disclosure.parentElement!);
  expect(header.queryByRole("link", { name: "Chat" })).not.toBeInTheDocument();
  expect(header.getByRole("button", { name: "Chat list options" })).toBeInTheDocument();
  expect(screen.queryByText("Recent history")).not.toBeInTheDocument();
  expect(disclosure).toHaveAttribute("aria-expanded", "true");

  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByRole("button", { name: "Quick question" })).not.toBeInTheDocument();
  expect(header.queryByRole("link", { name: "Search chats" })).not.toBeInTheDocument();
  expect(header.queryByRole("button", { name: "Chat list options" })).not.toBeInTheDocument();
  expect(state.push).not.toHaveBeenCalled();

  fireEvent.click(disclosure);
  expect(screen.getByRole("button", { name: "Quick question" })).toBeVisible();
  expect(header.queryByRole("link", { name: "Search chats" })).not.toBeInTheDocument();
  fireEvent.click(header.getByRole("button", { name: "Chat list options" }));
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
});

it("remembers the fold across page changes and keeps separate accounts and tenants", () => {
  state.ordinary = [row("ordinary-1", "Quick question", null, 1)];
  state.pathname = "/chat";
  const chat = render(<ChatSection collapsed={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Chat" }));
  chat.unmount();

  state.pathname = "/projects";
  const project = render(<ChatSection collapsed={false} />);
  expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByTestId("history-rows")).not.toBeInTheDocument();

  state.tenant = "org-b";
  project.rerender(<ChatSection collapsed={false} />);
  expect(screen.getByRole("button", { name: "Quick question" })).toBeVisible();

  state.tenant = "org-a";
  state.userId = "user-b";
  project.rerender(<ChatSection collapsed={false} />);
  expect(screen.getByRole("button", { name: "Quick question" })).toBeVisible();

  state.pathname = "/chat";
  state.userId = "user-a";
  project.rerender(<ChatSection collapsed={false} />);
  expect(screen.queryByTestId("history-rows")).not.toBeInTheDocument();
});

it("keeps the selected chat deep link when opening history or search", () => {
  state.pathname = "/chat";
  state.search = "id=chat-a";
  render(<ChatSection collapsed={false} />);
  expect(screen.queryByRole("link", { name: "Search chats" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "All chat history" })).not.toBeInTheDocument();
  expect(state.filters).toHaveBeenCalledWith(
    expect.objectContaining({
      navigationLinks: expect.objectContaining({
        historyHref: "/chat?id=chat-a&history=1",
        searchHref: "/chat?id=chat-a&history=search",
      }),
    }),
  );
});

it("does not let repeated More clicks outrun an in-flight page", async () => {
  state.ordinary = Array.from({ length: 8 }, (_, n) =>
    row(`ordinary-${n}`, `Ordinary ${n}`, null, n),
  );
  state.moreAvailable = true;
  let complete: (() => void) | undefined;
  state.fetchMore.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  render(<ChatSection collapsed={false} />);
  const more = screen.getByRole("button", { name: "More" });
  fireEvent.click(more);
  fireEvent.click(more);
  expect(state.fetchMore).toHaveBeenCalledOnce();
  await act(async () => complete?.());
});

it("keeps an older favourite ahead of newer ordinary chats in the first eight", () => {
  state.ordinary = [
    ...Array.from({ length: 8 }, (_, n) => row(`new-${n}`, `New ${n}`, null, n + 8)),
    { ...row("starred", "Starred", null, 1), is_favourite: true },
  ];
  render(<ChatSection collapsed={false} />);
  expect(screen.getByRole("button", { name: "Starred" })).toBeInTheDocument();
  expect(screen.getByTestId("history-rows").querySelectorAll("button")).toHaveLength(8);
});

it("sorts ordinary and shared rows in the selected title order", () => {
  state.shared = [row("shared-z", "Zeta", null, 9), row("shared-b", "Beta", null, 7)];
  state.ordinary = [row("ordinary-a", "Alpha", null, 1), row("ordinary-c", "Charlie", null, 2)];
  render(<ChatSection collapsed={false} />);
  act(() => state.filters.mock.lastCall?.[0].onSortChange("title:asc"));
  expect(screen.getByTestId("history-rows").textContent).toBe("AlphaBetaCharlieZeta");
});

it("uses a single flat list in the caller's merged order", () => {
  state.ordinary = [
    row("recent", "Recent", null, 9),
    { ...row("favorite", "Favorite", null, 1), is_favourite: true },
  ];
  state.shared = [row("shared-middle", "Shared middle", null, 5)];
  render(<ChatSection collapsed={false} />);
  const list = screen.getByTestId("history-rows");
  expect(list).toHaveAttribute("data-flat", "true");
  expect(list).toHaveAttribute("data-preserve-order", "true");
  expect(list.textContent).toBe("FavoriteRecentShared middle");
});

it("toggles the same chat disclosure exactly once from its label, blank area and arrow", () => {
  state.ordinary = [row("ordinary-1", "Quick question", null, 1)];
  render(<ChatSection collapsed={false} />);
  const disclosure = screen.getByRole("button", { name: "Chat" });
  fireEvent.click(within(disclosure).getByText("Chat"));
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  const arrow = disclosure.querySelector("svg:last-of-type");
  expect(arrow).not.toBeNull();
  fireEvent.click(arrow!);
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  expect(state.push).not.toHaveBeenCalled();
});
