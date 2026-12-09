import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { listProjects, updateProject } from "@/lib/projects-api";
import type { Project } from "@/types/projects";
import ProjectsPage from "./page";

vi.mock("@/lib/projects-api", () => ({
  listProjects: vi.fn(),
  updateProject: vi.fn(),
}));
vi.mock("@/hooks", () => ({
  usePermissions: () => ({ can: () => true, isLoading: false }),
}));
vi.mock("@/lib/locale-navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/projects/create-project-dialog", () => ({
  CreateProjectDialog: () => null,
}));
vi.mock("@/components/projects/project-card", () => ({
  ProjectCard: ({ project, actions }: { project: Project; actions?: ReactNode }) => (
    <article>
      <h3>{project.name}</h3>
      {actions}
    </article>
  ),
}));

const archivedAt = "2026-12-09T11:00:00Z";
const project = (name: string, canEdit: boolean, archivedAt: string | null = null) =>
  ({ id: name, name, can_edit: canEdit, archived_at: archivedAt }) as Project;

function showProjects() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProjectsPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  window.history.replaceState({}, "", "/projects");
});

it("moves an editable project to the archive and restores it into the active list", async () => {
  const user = userEvent.setup();
  let event = project("Trial project", true);
  const retained = project("Live project", false);
  vi.mocked(listProjects).mockImplementation(async ({ archived }) => {
    const items = [event, retained].filter((p) => Boolean(p.archived_at) === Boolean(archived));
    return { items, total: items.length };
  });
  vi.mocked(updateProject).mockImplementation(async (_, patch) => {
    event = { ...event, archived_at: patch.archived ? archivedAt : null };
    return event;
  });

  showProjects();
  expect(await screen.findByRole("heading", { name: "Trial project" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Archive Live project" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Archive Trial project" }));
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Trial project" })).toBeNull());
  expect(updateProject).toHaveBeenLastCalledWith("Trial project", { archived: true });

  await user.click(screen.getByRole("button", { name: "Archived" }));
  expect(await screen.findByRole("heading", { name: "Trial project" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Live project" })).toBeNull();
  expect(listProjects).toHaveBeenLastCalledWith(
    expect.objectContaining({ archived: true, skip: 0 }),
  );
  await user.click(screen.getByRole("button", { name: "Restore Trial project" }));
  expect(await screen.findByText("No archived projects")).toBeVisible();
  expect(updateProject).toHaveBeenLastCalledWith("Trial project", { archived: false });

  await user.click(screen.getByRole("button", { name: "Active" }));
  expect(await screen.findByRole("heading", { name: "Trial project" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Live project" })).toBeVisible();
});

it("keeps a read-only archived project visible without offering restore", async () => {
  const user = userEvent.setup();
  vi.mocked(listProjects).mockImplementation(async ({ archived }) => {
    const items = archived ? [project("Private review", false, archivedAt)] : [];
    return { items, total: items.length };
  });
  showProjects();
  await user.click(screen.getByRole("button", { name: "Archived" }));
  expect(await screen.findByRole("heading", { name: "Private review" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Restore Private review" })).toBeNull();
  expect(updateProject).not.toHaveBeenCalled();
});
