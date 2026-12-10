import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { Project } from "@/types/projects";
import { ProjectWorkflowHistory } from "./project-workflow-history";

vi.mock("./project-native-runs", () => ({
  ProjectNativeRuns: ({ projectId, view }: { projectId: string; view: string }) => (
    <div>
      {projectId}:{view}
    </div>
  ),
}));
vi.mock("./project-workflow-runs", () => ({
  ProjectWorkflowRuns: ({ includeNative }: { includeNative: boolean }) => (
    <div>{includeNative ? "Duplicated runs" : "Application tasks"}</div>
  ),
}));
it("uses the project native history while retaining existing application tasks without duplicating native runs", async () => {
  render(<ProjectWorkflowHistory project={{ id: "projectA", can_use: false } as Project} />);
  expect(screen.getByText("projectA:history")).toBeVisible();
  expect(screen.queryByText("Application tasks")).not.toBeInTheDocument();
  await userEvent.click(screen.getByText("Application submissions and files"));
  expect(screen.getByText("Application tasks")).toBeVisible();
  expect(screen.queryByText("Duplicated runs")).not.toBeInTheDocument();
});
