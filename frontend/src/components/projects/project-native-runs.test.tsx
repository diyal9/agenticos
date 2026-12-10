import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { useProjectNativeRuns } from "@/hooks/use-project-native-runs";
import type { ProjectNativeRun } from "@/lib/project-workflow-runs-api";
import { ProjectNativeRuns } from "./project-native-runs";

vi.mock("@/hooks/use-project-native-runs", () => ({ useProjectNativeRuns: vi.fn() }));
const refetch = vi.fn();
function run(id: string, changes: Partial<ProjectNativeRun> = {}): ProjectNativeRun {
  return {
    id,
    workflow_id: "workflow",
    workflow_name: id,
    workflow_version_id: "v1",
    root_run_id: id,
    retry_of_run_id: null,
    status: "running",
    mode: "real",
    depth: 0,
    triggered_by: "chat",
    source_conversation_id: null,
    source_message_id: null,
    can_open_conversation: false,
    pending_action: null,
    created_at: "2026-12-10T00:00:00Z",
    started_at: null,
    ended_at: null,
    children: [],
    ...changes,
  };
}
function response(items: ProjectNativeRun[], total = items.length) {
  return { data: { items, total }, isLoading: false, error: null, refetch };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useProjectNativeRuns).mockReturnValue(response([]));
});

it("places an actionable child chain before ongoing work and links to the exact source run", () => {
  const child = run("approval-child", {
    pending_action: "approval",
    status: "waiting_approval",
    source_conversation_id: "chat+one",
    can_open_conversation: true,
  });
  vi.mocked(useProjectNativeRuns).mockReturnValue(
    response([run("ongoing"), run("root", { status: "succeeded", children: [child] })]),
  );
  render(<ProjectNativeRuns projectId="projectA" view="current" />);
  const pending = screen.getByRole("region", { name: "Waiting for me" });
  expect(within(pending).getByText("root")).toBeVisible();
  expect(within(pending).getByText("approval-child")).toBeVisible();
  expect(within(pending).getByRole("link", { name: "Source conversation" })).toHaveAttribute(
    "href",
    "/chat?id=chat%2Bone&workflowRun=approval-child",
  );
  expect(within(pending).getByRole("link", { name: "Take action" })).toHaveAttribute(
    "href",
    "/workflows/workflow/runs/approval-child",
  );
  expect(
    within(screen.getByRole("region", { name: "In progress" })).getByText("ongoing"),
  ).toBeVisible();
});

it("keeps history separate and does not offer a conversation without server permission", () => {
  vi.mocked(useProjectNativeRuns).mockReturnValue(
    response([run("completed", { status: "succeeded", source_conversation_id: "private" })]),
  );
  render(<ProjectNativeRuns projectId="projectB" view="history" />);
  expect(screen.queryByRole("link", { name: "Source conversation" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View execution" })).toHaveAttribute(
    "href",
    "/workflows/workflow/runs/completed",
  );
  expect(screen.queryByText("Waiting for me")).not.toBeInTheDocument();
});

it("shows authoritative empty, loading and failed reads distinctly", async () => {
  const view = render(<ProjectNativeRuns projectId="p" view="current" />);
  expect(screen.getByText("No ongoing workflow tasks")).toBeVisible();
  vi.mocked(useProjectNativeRuns).mockReturnValue({ ...response([]), isLoading: true });
  view.rerender(<ProjectNativeRuns projectId="p" view="current" />);
  expect(screen.getByRole("status", { name: "Loading" })).toBeVisible();
  vi.mocked(useProjectNativeRuns).mockReturnValue({
    ...response([]),
    error: new Error("Unavailable"),
  });
  view.rerender(<ProjectNativeRuns projectId="p" view="current" />);
  expect(screen.getByRole("alert")).toHaveTextContent("Unavailable");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("requests the next server page rather than truncating a local collection", async () => {
  vi.mocked(useProjectNativeRuns).mockReturnValue(response([run("root")], 21));
  render(<ProjectNativeRuns projectId="p" view="history" />);
  await userEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(useProjectNativeRuns).toHaveBeenLastCalledWith("p", "history", 1);
});

it("retains a return path when polling shrinks the current result below the selected page", async () => {
  vi.mocked(useProjectNativeRuns).mockReturnValue(response([run("last")], 21));
  const view = render(<ProjectNativeRuns projectId="p" view="current" />);
  await userEvent.click(screen.getByRole("button", { name: "Next page" }));
  vi.mocked(useProjectNativeRuns).mockReturnValue(response([], 20));
  view.rerender(<ProjectNativeRuns projectId="p" view="current" />);
  await userEvent.click(screen.getByRole("button", { name: "Previous page" }));
  expect(useProjectNativeRuns).toHaveBeenLastCalledWith("p", "current", 0);
});
