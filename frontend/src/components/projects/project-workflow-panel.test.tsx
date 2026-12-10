import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useUrlState } from "@/hooks/use-url-state";
import type { Project } from "@/types/projects";
import { ProjectWorkflowPanel } from "./project-workflow-panel";

vi.mock("@/hooks/use-url-state", () => ({ useUrlState: vi.fn() }));
vi.mock("./project-workflow-workspace", () => ({
  ProjectWorkflowWorkspace: () => <div>Project execution</div>,
}));
vi.mock("./project-workflow-history", () => ({
  ProjectWorkflowHistory: () => <div>Scoped run history</div>,
}));
vi.mock("./project-workflow-runs", () => ({
  ProjectWorkflowRuns: () => <div>Scoped run history</div>,
}));

vi.mock("./project-native-runs", () => ({
  ProjectNativeRuns: () => <div>Native workflow tasks</div>,
}));

const setView = vi.fn();
const project = { id: "project-1", can_use: true } as Project;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useUrlState).mockReturnValue([null, setView]);
});

it("opens current execution and stores an explicit history selection in the URL", async () => {
  render(<ProjectWorkflowPanel project={project} />);
  expect(screen.getByText("Native workflow tasks")).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "History" }));
  expect(setView).toHaveBeenCalledWith("history");
});

it("opens the legacy run history destination and respects explicit URL selection", () => {
  const view = render(<ProjectWorkflowPanel project={project} initialView="history" />);
  expect(screen.getByText("Scoped run history")).toBeVisible();
  vi.mocked(useUrlState).mockReturnValue(["current", setView]);
  view.rerender(<ProjectWorkflowPanel project={project} initialView="history" />);
  expect(screen.getByText("Native workflow tasks")).toBeVisible();
});

it("does not load the project start workspace without permission to use the project", () => {
  render(<ProjectWorkflowPanel project={{ ...project, can_use: false }} />);
  expect(screen.getByText("Scoped run history")).toBeVisible();
  expect(screen.queryByText("Project execution")).not.toBeInTheDocument();
});

it("falls back to the selected destination when a stale view value is in the URL", () => {
  vi.mocked(useUrlState).mockReturnValue(["removed-view", setView]);
  render(<ProjectWorkflowPanel project={project} initialView="history" />);
  expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("Scoped run history")).toBeVisible();
});

it("opens the main-flow stage workspace explicitly without duplicating tasks on first load", async () => {
  render(<ProjectWorkflowPanel project={project} />);
  expect(screen.queryByText("Project execution")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Main workflow and stages" }));
  expect(screen.getByText("Project execution")).toBeVisible();
});
