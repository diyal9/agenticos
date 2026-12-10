import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { useSidebarStore } from "@/stores";
import type { ProjectChat } from "@/types";
import { ProjectRows } from "./project-rows";

const state = vi.hoisted(() => ({
  pathname: "/projects",
  projectId: null as string | null,
  id: "",
  chats: [] as ProjectChat[],
  hasMore: false,
  loadingMore: false,
  loadMore: vi.fn(),
  read: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams({ id: state.id }),
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => true }),
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjectOfConversation: () => ({ data: state.projectId }),
  useProjects: () => ({
    projects: [
      { id: "a", name: "Alpha" },
      { id: "b", name: "Beta" },
    ],
  }),
  useProjectChats: (projectId: string) => {
    state.read(projectId);
    return {
      chats: projectId === "a" ? state.chats : [],
      isLoading: false,
      error: null,
      hasMore: state.hasMore,
      loadingMore: state.loadingMore,
      loadMore: state.loadMore,
    };
  },
}));

function chat(index: number): ProjectChat {
  return {
    id: `chat-${index}`,
    title: `Topic ${index}`,
    created_at: "2026-12-09T04:00:00Z",
    updated_at: null,
    is_archived: false,
    owner: null,
    seen_by: [],
    working: null,
    here: [],
  };
}

beforeEach(() => {
  useSidebarStore.setState({ openGroups: [], closedGroups: [] });
  state.pathname = "/projects";
  state.projectId = null;
  state.id = "";
  state.chats = Array.from({ length: 9 }, (_, index) => chat(index));
  state.hasMore = false;
  state.loadingMore = false;
  vi.clearAllMocks();
});

it("keeps project navigation and disclosure separate, and reveals the next four chats in place", () => {
  const navigation = vi.fn();
  render(<ProjectRows collapsed={false} onNavigate={navigation} />);
  const alpha = within(screen.getByRole("group", { name: "Alpha" }));
  const beta = within(screen.getByRole("group", { name: "Beta" }));
  const toggle = alpha.getByRole("button", { name: /Expand.*Alpha/ });
  expect(alpha.getByRole("link", { name: "Alpha" })).toHaveAttribute("href", "/projects/a");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(state.read).not.toHaveBeenCalled();

  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(state.read.mock.calls).toEqual([["a"]]);
  expect(beta.queryByRole("link", { name: /Topic/ })).not.toBeInTheDocument();
  expect(alpha.getAllByRole("link", { name: /Topic/ })).toHaveLength(4);
  fireEvent.click(alpha.getByRole("button", { name: "More" }));
  expect(alpha.getAllByRole("link", { name: /Topic/ })).toHaveLength(8);
  fireEvent.click(alpha.getByRole("button", { name: "More" }));
  expect(alpha.getAllByRole("link", { name: /Topic/ })).toHaveLength(9);
  expect(alpha.queryByRole("button", { name: "More" })).not.toBeInTheDocument();
  const topic = alpha.getByRole("link", { name: "Topic 0" });
  expect(topic).toHaveAttribute("href", "/chat?id=chat-0");
  fireEvent.click(topic);
  expect(navigation).toHaveBeenCalledOnce();
});

it("restores a saved fold on remount and marks a selected project chat", async () => {
  state.pathname = "/chat";
  state.id = "chat-2";
  const first = render(<ProjectRows collapsed={false} />);
  const toggle = screen.getByRole("button", { name: /Expand.*Alpha/ });
  fireEvent.click(toggle);
  expect(screen.getByRole("link", { name: "Topic 2" })).toHaveAttribute("aria-current", "page");
  fireEvent.click(toggle);
  first.unmount();

  await act(() => useSidebarStore.persist.rehydrate());
  render(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("button", { name: /Expand.*Alpha/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(screen.queryByRole("link", { name: "Topic 2" })).not.toBeInTheDocument();
});

it("fetches another server page when the next four are not cached", () => {
  state.chats = state.chats.slice(0, 4);
  state.hasMore = true;
  const view = render(<ProjectRows collapsed={false} />);
  fireEvent.click(screen.getByRole("button", { name: /Expand.*Alpha/ }));
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  expect(state.loadMore).toHaveBeenCalledOnce();
  state.loadingMore = true;
  view.rerender(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("button", { name: "More" })).toBeDisabled();
  state.loadingMore = false;
  state.hasMore = false;
  state.chats.push(chat(4));
  view.rerender(<ProjectRows collapsed={false} />);
  expect(screen.getAllByRole("link", { name: /Topic/ })).toHaveLength(5);
});

it("marks the project containing the opened conversation", () => {
  state.pathname = "/chat";
  state.id = "chat-1";
  state.projectId = "a";
  render(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("link", { name: "Alpha" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Beta" })).not.toHaveAttribute("aria-current");
});
