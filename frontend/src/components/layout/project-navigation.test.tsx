import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { ProjectRows } from "./project-rows";

const state = vi.hoisted(() => ({
  pathname: "/projects",
  projectId: null as string | null,
  id: "",
  readChats: vi.fn(),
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
  useProjectChats: state.readChats,
}));

beforeEach(() => {
  state.pathname = "/projects";
  state.projectId = null;
  state.id = "";
  vi.clearAllMocks();
});

it("opens project homes directly without loading or expanding project conversations", () => {
  const navigation = vi.fn();
  render(<ProjectRows collapsed={false} onNavigate={navigation} />);
  const alpha = screen.getByRole("link", { name: "Alpha" });
  expect(alpha).toHaveAttribute("href", "/projects/a");
  expect(screen.getByRole("link", { name: "Beta" })).toHaveAttribute("href", "/projects/b");
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
  expect(state.readChats).not.toHaveBeenCalled();
  fireEvent.click(alpha);
  expect(navigation).toHaveBeenCalledOnce();
});

it("keeps accessible project shortcuts in the collapsed rail", () => {
  const navigation = vi.fn();
  render(<ProjectRows collapsed onNavigate={navigation} />);
  const alpha = screen.getByRole("link", { name: "Alpha" });
  expect(alpha).toHaveAttribute("href", "/projects/a");
  expect(alpha).toHaveAttribute("title", "Alpha");
  expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Beta" })).toHaveAttribute("title", "Beta");
  fireEvent.click(alpha);
  expect(navigation).toHaveBeenCalledOnce();
  expect(state.readChats).not.toHaveBeenCalled();
});

it("updates the active project when moving between project pages", () => {
  state.pathname = "/zh/projects/a";
  const view = render(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("link", { name: "Alpha" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Beta" })).not.toHaveAttribute("aria-current");
  state.pathname = "/projects/b/files";
  view.rerender(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("link", { name: "Alpha" })).not.toHaveAttribute("aria-current");
  expect(screen.getByRole("link", { name: "Beta" })).toHaveAttribute("aria-current", "page");
  expect(state.readChats).not.toHaveBeenCalled();
});

it("marks the project containing the opened conversation", () => {
  state.pathname = "/chat";
  state.id = "chat-1";
  state.projectId = "a";
  render(<ProjectRows collapsed={false} />);
  expect(screen.getByRole("link", { name: "Alpha" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Beta" })).not.toHaveAttribute("aria-current");
});
