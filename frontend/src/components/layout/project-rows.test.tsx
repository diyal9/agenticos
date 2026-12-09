import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProjectRows } from "./project-rows";

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock("@/hooks/use-projects", () => ({
  useProjectOfConversation: () => ({ data: null }),
  useProjects: () => ({
    projects: [
      {
        id: "sales",
        name: "Sales",
        can_use: true,
      },
    ],
  }),
}));
it("opens the project without offering a separate chat shortcut", () => {
  const navigate = vi.fn();
  render(<ProjectRows collapsed={false} onNavigate={navigate} />);
  const link = screen.getByRole("link", { name: "Sales" });
  expect(link).toHaveAttribute("href", "/projects/sales");
  fireEvent.click(link);
  expect(navigate).toHaveBeenCalledOnce();
  expect(screen.queryByRole("link", { name: "New chat in Sales" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /history/i })).not.toBeInTheDocument();
});
