import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SidebarRecentConversations } from "./sidebar-recent-conversations";

const source = vi.hoisted(() => ({
  project: [] as Array<{ id: string; title: string; project_id: string; unread?: boolean }>,
  ordinary: [] as Array<{ id: string; title: string; project_id: null; unread?: boolean }>,
  loading: false,
  error: false,
  canViewProjects: true,
  retryProject: vi.fn(),
  retryOrdinary: vi.fn(),
  queries: vi.fn(),
  projectsEnabled: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("id=ordinary-1"),
}));
vi.mock("@/hooks/use-conversations", () => ({
  useConversations: (query: { projectScope: "only" | "exclude" }, enabled: boolean) => {
    source.queries(query.projectScope, enabled);
    return {
      conversations: query.projectScope === "only" ? source.project : source.ordinary,
      listLoading: source.loading,
      listError: source.error,
      retryList: query.projectScope === "only" ? source.retryProject : source.retryOrdinary,
    };
  },
}));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: ({ enabled }: { enabled: boolean }) => {
    source.projectsEnabled(enabled);
    return { projects: [{ id: "project-1", name: "Mars" }] };
  },
}));
vi.mock("@/hooks/use-permissions", () => ({
  usePermissions: () => ({ can: () => source.canViewProjects }),
}));

beforeEach(() => {
  source.project = [];
  source.ordinary = [];
  source.loading = false;
  source.error = false;
  source.canViewProjects = true;
  vi.clearAllMocks();
});

it("groups project threads and ordinary chats in one navigation list with old deep links", () => {
  source.project = [{ id: "project-chat-1", title: "Build notes", project_id: "project-1" }];
  source.ordinary = [{ id: "ordinary-1", title: "Quick question", project_id: null }];
  const onNavigate = vi.fn();
  render(<SidebarRecentConversations collapsed={false} onNavigate={onNavigate} />);

  expect(screen.getByText("Mars")).toBeVisible();
  expect(screen.getByText("Recent chats")).toBeVisible();
  expect(screen.getByRole("link", { name: "Build notes" })).toHaveAttribute(
    "href",
    "/chat?id=project-chat-1",
  );
  const ordinary = screen.getByRole("link", { name: "Quick question" });
  expect(ordinary).toHaveAttribute("aria-current", "page");
  fireEvent.click(ordinary);
  expect(onNavigate).toHaveBeenCalledOnce();
  expect(screen.getByRole("link", { name: "All chat history" })).toHaveAttribute(
    "href",
    "/chat?history=1",
  );
  expect(screen.getByRole("link", { name: "Search chats" })).toHaveAttribute(
    "href",
    "/chat?history=search",
  );
});

it("keeps search and full history reachable on the collapsed rail without fetching rows", () => {
  render(<SidebarRecentConversations collapsed />);
  expect(source.queries).toHaveBeenCalledWith("only", false);
  expect(source.queries).toHaveBeenCalledWith("exclude", false);
  expect(source.projectsEnabled).toHaveBeenCalledWith(false);
  expect(screen.queryByText("Recent chats")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "All chat history" })).toHaveAttribute(
    "href",
    "/chat?history=1",
  );
});

it("shows loading, retry and an empty state without claiming a failed list is empty", () => {
  source.loading = true;
  const view = render(<SidebarRecentConversations collapsed={false} />);
  expect(screen.getByRole("status", { name: "Loading chat history…" })).toBeVisible();
  source.loading = false;
  source.error = true;
  view.rerender(<SidebarRecentConversations collapsed={false} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Chat history could not be loaded.");
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(source.retryProject).toHaveBeenCalledOnce();
  expect(source.retryOrdinary).toHaveBeenCalledOnce();
  source.error = false;
  view.rerender(<SidebarRecentConversations collapsed={false} />);
  expect(screen.getByText("No conversations yet")).toBeVisible();
});

it("does not ask for project names without project view permission", () => {
  source.canViewProjects = false;
  render(<SidebarRecentConversations collapsed={false} />);
  expect(source.projectsEnabled).toHaveBeenCalledWith(false);
});
