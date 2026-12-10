import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import WorkflowsPage from "./manage/page";
import EditorHome from "./page";
import { EmployeeWorkflowActivity as EmployeeHome } from "@/components/workflows/employee-workflow-activity";
import { ContinuationActions } from "@/components/workflows/workflow-launch-catalog";
import { apiClient } from "@/lib/api-client";
import type { ProjectWorkflowRun } from "@/lib/project-workflow-api";
import type { WorkflowProjectBinding } from "@/lib/workflows/workflows-api";
import { useAuthStore, useOrgStore } from "@/stores";
import type { WorkflowRead } from "@/lib/workflows/types";

/**
 * The workflows list: its status filter, and the permission that hides both
 * creation controls. The create button and per-row duplicate are gated on
 * `workflows:create`, so a caller without it must not see them — not see them and
 * then 403.
 */

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
  };
});
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// A page of five, not fifty: crossing a page boundary is the behaviour under
// test, and fifty full cards per render ran past the timeout on a loaded CI runner.
const TEST_PAGE = 5;
vi.mock("@/components/ui/list-controls", async () => {
  const actual = await vi.importActual<typeof import("@/components/ui/list-controls")>(
    "@/components/ui/list-controls",
  );
  return {
    ...actual,
    useListControls: <T,>(args: Parameters<typeof actual.useListControls<T>>[0]) =>
      actual.useListControls<T>({ ...args, pageSize: TEST_PAGE }),
  };
});
let params = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/workflows",
  useSearchParams: () => params,
}));

const perms = vi.hoisted(() => ({ can: (_permission: string): boolean => true }));
vi.mock("@/hooks/use-permissions", () => ({ usePermissions: () => ({ can: perms.can }) }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function workflow(name: string, status: WorkflowRead["status"]): WorkflowRead {
  return {
    id: `${name}-id`,
    slug: name.toLowerCase(),
    name,
    description: null,
    status,
    visibility: "private",
    owner_user_id: "u1",
    current_version_id: status === "published" ? "v1" : null,
    live_trigger: null,
    tags: [],
    trigger_active: null,
    draft_revision: 0,
    entry_node: null,
    step_count: 0,
    last_run: null,
    created_at: "2026-07-01T00:00:00Z",
    updated_at: "2026-07-01T00:00:00Z",
  };
}

const WORKFLOWS = [
  workflow("Live", "published"),
  workflow("Draft", "draft"),
  workflow("Old", "archived"),
];

/** Serve `rows` from `/workflows` the way the paged route does — a `skip`/`limit` window. */
function serve(
  rows: WorkflowRead[],
  bindings: WorkflowProjectBinding[] | Error = [],
  history: { id: string; workflow_id: string; status: string; started_at?: string }[] = [],
  projectRuns: Record<string, ProjectWorkflowRun[]> = {},
  approvals: Record<string, { title: string; status: string; can_decide: boolean }[]> = {},
) {
  vi.mocked(apiClient.get).mockImplementation((path: string, config?: unknown) => {
    if (path === "/projects/flow/workflow-bindings") return Promise.resolve([]);
    if (path.endsWith("/graph"))
      return Promise.resolve({ graph: { nodes: [], edges: [], bindings: [], scopes: [] } });
    if (path === "/workflows/launch-catalog")
      return bindings instanceof Error ? Promise.reject(bindings) : Promise.resolve({ bindings });
    const project = /^\/projects\/([^/]+)\/workflow$/.exec(path)?.[1];
    if (project) return Promise.resolve({ runs: projectRuns[project] ?? [] });
    if (path === "/workflow-approvals") {
      const query = new URLSearchParams((config as { params: [string, string][] }).params);
      const items = approvals[query.get("workflow_run_id") ?? ""] ?? [];
      return Promise.resolve({ items, total: items.length });
    }
    if (path === "/workflow-runs") {
      const raw = (config as { params: Record<string, string> | [string, string][] }).params;
      const query = new URLSearchParams(raw);
      const statuses = query.getAll("status");
      const matching = history.filter((run) => !statuses.length || statuses.includes(run.status));
      const skip = Number(query.get("skip"));
      return Promise.resolve({
        items: matching.slice(skip, skip + Number(query.get("limit"))),
        total: matching.length,
      });
    }
    if (path === "/workflows") {
      const params = (config as { params?: { skip?: string; limit?: string } } | undefined)?.params;
      const skip = Number(params?.skip ?? 0);
      const limit = Number(params?.limit ?? 50);
      return Promise.resolve({ items: rows.slice(skip, skip + limit), total: rows.length });
    }
    return Promise.resolve({ items: [], total: 0 });
  });
}

async function showFilters() {
  const toggle = screen.queryByRole("button", { name: /^Filters/ });
  if (toggle?.getAttribute("aria-expanded") === "false") await userEvent.click(toggle);
}

async function openWorkflowGroup(title: string) {
  const label = await screen.findByText(title);
  const group = label.closest("details");
  if (!group) throw new Error(`Expected a disclosure for ${title}`);
  expect(group).not.toHaveAttribute("open");
  await userEvent.click(label);
  return within(group);
}

beforeEach(() => {
  params = new URLSearchParams();
  window.history.replaceState({}, "", "/workflows");
  perms.can = () => true;
  vi.mocked(apiClient.get).mockReset();
  serve(WORKFLOWS);
});

describe("existing execution entry components", () => {
  const linked = {
    ...workflow("Review", "published"),
    tags: ["project-continuation"],
    last_run: { id: "r1", mode: "real" as const, status: "succeeded" as const, created_at: null },
  };
  const binding = {
    workflow_id: linked.id,
    project_id: "p1",
    project_name: "Launch team",
    active_run: null,
    latest_result: linked.last_run,
    unscoped_active_run: null,
    unscoped_result: null,
    is_entrypoint: false,
    can_start: true,
  };

  it("orders the published stages and keeps development in a separate group", async () => {
    const stage = (name: string, number: string, tags: string[] = []) => ({
      ...workflow(name, "published"),
      live_trigger: "trigger.workflow_call" as const,
      tags: [`product-stage-${number}`, ...tags],
    });
    serve([
      stage("Implementation", "05"),
      stage("Playtest rehearsal", "02", ["rehearsal"]),
      stage("Kickoff", "04"),
      stage("Internal shadow", "02", ["internal-validation"]),
      { ...stage("Archived project lock", "03"), status: "archived" },
      { ...stage("Unpublished project lock", "03"), current_version_id: null, status: "draft" },
      stage("Intake", "01"),
      stage("Playtest", "02"),
    ]);
    render(<EmployeeHome />, { wrapper });
    const overview = within(await screen.findByRole("region", { name: "Workflow stages" }));
    const approval = within(overview.getByRole("region", { name: "Product approval" }));
    const development = within(overview.getByRole("region", { name: "Game development" }));
    expect(approval.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/workflows/Intake-id/runs",
      "/workflows/Playtest-id/runs",
      "/workflows/Kickoff-id/runs",
    ]);
    expect(development.getByRole("link")).toHaveAttribute(
      "href",
      "/workflows/Implementation-id/runs",
    );
    expect(overview.queryByText("Project lock")).toBeNull();
  });

  it("pins designated entries, groups a shared continuation by every visible project and keeps unbound entries", async () => {
    const priorUser = useAuthStore.getState().user;
    const priorOrg = useOrgStore.getState().activeOrgId;
    useAuthStore.setState({
      user: {
        id: "member",
        email: "member@example.test",
        is_active: true,
        created_at: "2026-01-01",
      },
    });
    useOrgStore.setState({ activeOrgId: "team" });
    const primary = {
      ...workflow("Intake", "published"),
      tags: ["main-entry", "game-product-prototype"],
    };
    const unbound = { ...workflow("Unassigned", "published"), tags: ["project-continuation"] };
    serve(
      [linked, ...WORKFLOWS, unbound, primary],
      [
        binding,
        {
          ...binding,
          project_id: "p2",
          project_name: "Second project",
          active_run: { ...linked.last_run, id: "p2-pending", status: "running" },
        },
      ],
      [
        {
          id: "r1",
          workflow_id: linked.id,
          status: "succeeded",
          started_at: "2026-10-01T12:00:00Z",
        },
        ...Array.from({ length: 25 }, (_, i) => ({
          id: "success-" + i,
          workflow_id: linked.id,
          status: "succeeded",
        })),
        { id: "earlier-active", workflow_id: linked.id, status: "waiting_for_user" },
      ],
    );
    const { unmount } = render(<EmployeeHome />, { wrapper });
    onTestFinished(() => {
      unmount();
      useAuthStore.setState({ user: priorUser });
      useOrgStore.setState({ activeOrgId: priorOrg });
    });
    const projectsLabel = await screen.findByText("Project workflows and history");
    const projects = await openWorkflowGroup("Project workflows and history");
    const main = screen.getByRole("region", { name: "Main workflows" });
    const active = await screen.findByRole("region", { name: "Current work" });
    expect(within(active).getByRole("link", { name: "View this run" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/earlier-active",
    );
    expect(
      active.compareDocumentPosition(projectsLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(active.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      main.compareDocumentPosition(projectsLabel) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(main).getByText(/Intake → Playtest/)).toBeVisible();
    expect(projects.getByRole("link", { name: "Launch team" })).toHaveAttribute(
      "href",
      "/projects/p1",
    );
    expect(
      projects
        .getAllByRole("link", { name: /^(Start run|View this run)$/ })
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/workflows/Review-id/runs?start=published&project=p1",
      "/workflows/Review-id/runs/p2-pending",
    ]);
    expect(projects.getAllByRole("link", { name: "View result" })[0]).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/r1?tab=output",
    );
    const ordinary = screen.getByRole("region", { name: "Available workflows" });
    expect(within(ordinary).queryByText("Review")).toBeNull();
    expect(within(ordinary).getByText("Unassigned")).toBeVisible();
    const recent = screen.getByRole("region", { name: "My latest run" });
    expect(within(recent).getByRole("link", { name: "View result" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/r1?tab=output",
    );
    expect(vi.mocked(apiClient.get).mock.calls.map(([path]) => path)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/r1\/(graph|nodes)/)]),
    );
  });

  it("shows a retry when bindings fail and resumes an unfinished run after recovery", async () => {
    const rows = [
      { ...linked, last_run: { ...linked.last_run, status: "waiting_for_user" as const } },
      ...WORKFLOWS,
    ];
    serve(rows, new Error("offline"));
    render(<EmployeeHome />, { wrapper });
    expect(await screen.findByText("Project links could not be loaded.")).toBeVisible();
    expect(screen.queryByText("Review")).toBeNull();
    expect(screen.getByRole("link", { name: "Start run" })).toBeVisible();
    serve(rows, [
      {
        ...binding,
        latest_result: null,
        unscoped_active_run: { ...linked.last_run, id: "legacy", status: "waiting_for_user" },
      },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    const projects = await openWorkflowGroup("Project workflows and history");
    expect(projects.getByRole("link", { name: "View this run" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/legacy",
    );
    expect(screen.getByText("Pending run without a project")).toBeVisible();
  });

  it("honors the catalog's project run grant without general launch permission", async () => {
    perms.can = (permission) => permission !== "workflows:run";
    serve([linked, ...WORKFLOWS], [{ ...binding, latest_result: null }]);
    render(<EmployeeHome />, { wrapper });
    const projects = await openWorkflowGroup("Project workflows and history");
    expect(projects.getByRole("link", { name: "Start run" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs?start=published&project=p1",
    );
    expect(screen.queryByRole("region", { name: "Available workflows" })).toBeNull();
  });

  it("refuses a project launch denied by the catalog despite general run permission", async () => {
    serve([linked], [{ ...binding, can_start: false, latest_result: null }]);
    render(<EmployeeHome />, { wrapper });
    const projects = await openWorkflowGroup("Project workflows and history");
    expect(projects.getByRole("link", { name: "Launch team" })).toHaveAttribute(
      "href",
      "/projects/p1",
    );
    expect(projects.queryByRole("link", { name: "Start run" })).toBeNull();
  });

  it("keeps history-only actions from starting a new run even with an allowed binding", () => {
    render(<ContinuationActions workflow={linked} binding={binding} canRun showStart={false} />);
    expect(screen.queryByRole("link", { name: "Start run" })).toBeNull();
    expect(screen.getByRole("link", { name: "View result" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/r1?tab=output",
    );
  });
  it("offers the result to a viewer without showing a launch action", async () => {
    perms.can = (permission) => permission !== "workflows:run";
    serve([linked, ...WORKFLOWS], [{ ...binding, can_start: false }]);
    render(<EmployeeHome />, { wrapper });
    const projects = await openWorkflowGroup("Project workflows and history");
    expect(projects.getByRole("link", { name: "View result" })).toHaveAttribute(
      "href",
      "/workflows/Review-id/runs/r1?tab=output",
    );
    expect(projects.queryByRole("link", { name: "Start run" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Available workflows" })).toBeNull();
  });

  it("keeps chat-only continuations launchable as ordinary tools without an empty project row", async () => {
    const chat = { ...linked, live_trigger: "trigger.chat" };
    serve([chat], [{ ...binding, latest_result: null }]);
    render(<EmployeeHome />, { wrapper });
    expect(await screen.findByRole("link", { name: "Start in chat" })).toHaveAttribute(
      "href",
      "/chat?new=workflow&workflow=Review-id",
    );
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith("/workflows/launch-catalog"));
    expect(screen.queryByText("Project workflows and history")).toBeNull();
  });

  it("shows one entry per project and isolates validation launchers and their pending runs", async () => {
    const priorUser = useAuthStore.getState().user;
    const priorOrg = useOrgStore.getState().activeOrgId;
    useAuthStore.setState({
      user: {
        id: "member",
        email: "member@example.test",
        is_active: true,
        created_at: "2026-01-01",
      },
    });
    useOrgStore.setState({ activeOrgId: "team" });
    const rehearsal = {
      ...workflow("Product rehearsal", "published"),
      tags: ["main-entry", "product-approval-entry", "rehearsal"],
    };
    const legacy = { ...workflow("Intake", "published"), tags: ["main-entry"] };
    const tool = { ...workflow("Already waiting", "published"), tags: ["internal-validation"] };
    const experiment = {
      ...workflow("Standalone experiment", "published"),
      live_trigger: "trigger.chat" as const,
      tags: ["internal-validation"],
    };
    const intake = { ...workflow("Requirements", "published"), tags: ["product-stage-01"] };
    const prototype = {
      ...workflow("Playable prototype", "published"),
      tags: ["product-stage-02"],
    };
    const kickoff = { ...workflow("Legacy kickoff", "published"), tags: ["project-stage-04"] };
    const implementation = {
      ...workflow("Old development", "published"),
      tags: ["project-stage-05"],
    };
    const run = (
      id: string,
      workflowId: string,
      status: ProjectWorkflowRun["status"],
      root = id,
    ): ProjectWorkflowRun => ({
      id,
      workflow_id: workflowId,
      workflow_version_id: "v1",
      root_run_id: root,
      retry_of_run_id: null,
      causation_run_id: root === id ? null : root,
      depth: root === id ? 0 : 1,
      status,
      triggered_by: "member",
      created_at: root === "old-root" ? "2026-11-01" : "2026-12-01",
    });
    serve(
      [
        rehearsal,
        legacy,
        tool,
        experiment,
        intake,
        prototype,
        kickoff,
        implementation,
        ...WORKFLOWS,
      ],
      [
        { ...binding, workflow_id: rehearsal.id, project_name: "Ball duel", is_entrypoint: true },
        {
          ...binding,
          workflow_id: legacy.id,
          project_name: "Hoop roll",
          project_id: "p2",
          is_entrypoint: true,
        },
        { ...binding, workflow_id: legacy.id, project_name: "Ball duel", is_entrypoint: false },
        {
          ...binding,
          workflow_id: kickoff.id,
          project_id: "p2",
          active_run: { ...linked.last_run, id: "hoop-kickoff", status: "waiting_approval" },
          latest_result: null,
        },
        {
          ...binding,
          workflow_id: implementation.id,
          project_id: "p2",
          latest_result: null,
          unscoped_result: { ...linked.last_run, id: "unscoped-implementation" },
        },
      ],
      [
        { id: "old-pending", workflow_id: tool.id, status: "waiting_approval" },
        { id: "daily-pending", workflow_id: legacy.id, status: "running" },
      ],
      {
        p1: [
          run("root", rehearsal.id, "running"),
          run("intake", intake.id, "succeeded", "root"),
          run("prototype", prototype.id, "waiting_approval", "root"),
          run("old-root", rehearsal.id, "succeeded"),
          run("previous-implementation", implementation.id, "succeeded", "old-root"),
        ],
      },
      {
        prototype: [{ title: "Confirm playtest feedback", status: "pending", can_decide: true }],
        "hoop-kickoff": [{ title: "Other approver", status: "pending", can_decide: false }],
      },
    );
    const { unmount } = render(<EmployeeHome />, { wrapper });
    onTestFinished(() => {
      unmount();
      useAuthStore.setState({ user: priorUser });
      useOrgStore.setState({ activeOrgId: priorOrg });
    });
    const main = within(await screen.findByRole("region", { name: "Project workflows" }));
    expect(main.getByRole("button", { name: "Ball duel" })).toHaveAttribute("aria-pressed", "true");
    expect(main.getByRole("link", { name: "Open project workflow" })).toHaveAttribute(
      "href",
      "/projects/p1?tab=workflow&workflowView=current",
    );
    expect(await main.findByRole("link", { name: /Confirm playtest feedback/ })).toHaveAttribute(
      "href",
      "/projects/p1?tab=workflow&workflowView=current&workflowRun=prototype",
    );
    expect(main.getByText("Awaiting my approval")).toBeVisible();
    expect(main.getByRole("link", { name: /Requirements intake/ })).toHaveAttribute(
      "href",
      "/projects/p1?tab=workflow&workflowView=current&workflowRun=intake",
    );
    expect(main.queryByRole("link", { name: /Implement, retest and confirm/ })).toBeNull();
    await userEvent.click(main.getByRole("button", { name: "Hoop roll" }));
    expect(new URL(window.location.href).searchParams.get("workflowProject")).toBe("p2");
    expect(main.getByRole("link", { name: "Open project workflow" })).toHaveAttribute(
      "href",
      "/projects/p2?tab=workflow&workflowView=current",
    );
    expect(
      await main.findByRole("link", { name: /PRD and kickoff.*Waiting for approval/ }),
    ).toHaveAttribute("href", "/workflows/Legacy kickoff-id/runs/hoop-kickoff");
    expect(main.queryByText("Awaiting my approval")).toBeNull();
    expect(main.queryByText("Confirm playtest feedback")).toBeNull();
    expect(main.queryByRole("link", { name: /Implement, retest and confirm/ })).toBeNull();
    expect(main.queryByRole("link", { name: "Start run" })).toBeNull();
    const active = within(screen.getByRole("region", { name: "Current work" }));
    expect(await active.findByText("Intake")).toBeVisible();
    expect(active.queryByText("Already waiting")).toBeNull();
    const tools = await openWorkflowGroup("Available workflows");
    expect(tools.queryByText("Standalone experiment")).toBeNull();
    const validation = await openWorkflowGroup("Rehearsals and validation");
    expect(validation.getByRole("link", { name: "View this run" })).toHaveAttribute(
      "href",
      "/workflows/Already waiting-id/runs/old-pending",
    );
    expect(validation.getByRole("link", { name: "Start in chat" })).toHaveAttribute(
      "href",
      "/chat?new=workflow&workflow=Standalone%20experiment-id",
    );
  });

  it("finds scoped legacy continuations after an older entrypoint failed", async () => {
    const entry = {
      ...workflow("Legacy intake", "published"),
      tags: ["main-entry", "project-stage-01"],
    };
    const prototype = { ...workflow("Prototype", "published"), tags: ["project-stage-02"] };
    const kickoff = { ...workflow("Kickoff", "published"), tags: ["project-stage-04"] };
    const exercise = { ...workflow("Exercise", "published"), tags: ["project-stage-04"] };
    const retest = { ...workflow("Retest", "published"), tags: ["project-stage-05"] };
    const root: ProjectWorkflowRun = {
      id: "intake-run",
      workflow_id: entry.id,
      workflow_version_id: "v1",
      root_run_id: "intake-run",
      retry_of_run_id: null,
      causation_run_id: null,
      depth: 0,
      status: "failed",
      triggered_by: "api",
      created_at: "2026-12-01T12:00:00Z",
    };
    const terminal = (
      flow: WorkflowRead,
      id: string,
      status: ProjectWorkflowRun["status"],
      day: string,
    ) => ({
      ...binding,
      workflow_id: flow.id,
      latest_result: { id, mode: "real" as const, status, created_at: `2026-12-${day}T12:00:00Z` },
    });
    serve(
      [entry, prototype, kickoff, exercise, retest],
      [
        { ...binding, workflow_id: entry.id, is_entrypoint: true, latest_result: null },
        terminal(prototype, "prototype-result", "succeeded", "02"),
        terminal(kickoff, "signed-run", "failed", "03"),
        terminal(exercise, "cancelled-exercise", "cancelled", "08"),
        terminal(retest, "producer-confirmed-run", "succeeded", "04"),
      ],
      [],
      {
        p1: [
          root,
          {
            ...root,
            id: "failed-prototype",
            workflow_id: prototype.id,
            causation_run_id: root.id,
            depth: 1,
          },
        ],
      },
    );
    render(<EmployeeHome />, { wrapper });
    const stages = within(await screen.findByRole("region", { name: "Project workflows" }));
    expect(
      await stages.findByRole("link", { name: /Prototype and playtest.*Succeeded/ }),
    ).toHaveAttribute("href", "/workflows/Prototype-id/runs/prototype-result?tab=output");
    expect(stages.getByRole("link", { name: /PRD and kickoff.*Failed/ })).toHaveAttribute(
      "href",
      "/workflows/Kickoff-id/runs/signed-run",
    );
    expect(
      stages.getByRole("link", { name: /Implement, retest and confirm.*Succeeded/ }),
    ).toHaveAttribute("href", "/workflows/Retest-id/runs/producer-confirmed-run?tab=output");
  });

  it("offers published chat and manual entries apart from the design catalog", async () => {
    serve([...WORKFLOWS, { ...workflow("Feedback", "published"), live_trigger: "trigger.chat" }]);
    render(<EmployeeHome />, { wrapper });
    expect(await screen.findByRole("link", { name: "Start in chat" })).toHaveAttribute(
      "href",
      "/chat?new=workflow&workflow=Feedback-id",
    );
    expect(screen.getByRole("link", { name: "Start run" })).toHaveAttribute(
      "href",
      "/workflows/Live-id/runs?start=published",
    );
    expect(screen.queryByText("Draft")).toBeNull();
  });
});
describe("the workflows list", () => {
  it("keeps workflow editing as the root entry without querying execution tasks", async () => {
    render(<EditorHome />, { wrapper });
    expect(await screen.findByRole("link", { name: "Open Live" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Workflow editor" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Workflow runs" })).toHaveAttribute(
      "href",
      "/workflows/runs",
    );
    expect(screen.queryByRole("region", { name: "Workflow stages" })).toBeNull();
    expect(screen.queryByText("My recent run")).toBeNull();
    expect(
      vi
        .mocked(apiClient.get)
        .mock.calls.some(
          ([path]) => path === "/workflows/launch-catalog" || path === "/workflow-runs",
        ),
    ).toBe(false);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("keeps manual launch discoverable in the row menu but not as the editing action", async () => {
    serve([...WORKFLOWS, { ...workflow("Chat only", "published"), live_trigger: "trigger.chat" }]);
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });
    expect(screen.queryByRole("link", { name: /Run the published version/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More for Live" }));
    expect(
      screen.getByRole("menuitem", { name: "Run the published version of Live" }),
    ).toHaveAttribute("href", "/workflows/Live-id/runs?start=published");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "More for Chat only" }));
    expect(screen.queryByRole("menuitem", { name: /Run the published version/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Runs of Chat only" })).toHaveAttribute(
      "href",
      "/workflows/Chat only-id/runs",
    );
  });

  it("shows a load failure with retry instead of an empty catalog", async () => {
    vi.mocked(apiClient.get).mockRejectedValue(new Error("network unavailable"));
    render(<WorkflowsPage />, { wrapper });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this list");
    expect(screen.getByText("network unavailable")).toBeVisible();
    serve(WORKFLOWS);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Open Live" })).toBeVisible();
  });

  it("starts with unarchived drafts and published definitions and shows archived records on request", async () => {
    render(<WorkflowsPage />, { wrapper });

    // The name is a link; the status badge beside it can carry the same word.
    expect(await screen.findByRole("link", { name: "Open Live" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Draft" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open Old" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "All (including archived)" }));
    expect(screen.getByRole("link", { name: "Open Draft" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Old" })).toBeInTheDocument();
    expect(new URL(window.location.href).searchParams.get("status")).toBe("all");
  });

  it("returns from Published to all unarchived definitions and restores the default URL", async () => {
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Draft" });
    await userEvent.click(screen.getByRole("button", { name: /^Published$/ }));
    expect(screen.queryByRole("link", { name: "Open Draft" })).toBeNull();
    expect(new URL(window.location.href).searchParams.get("status")).toBe("published");
    await userEvent.click(screen.getByRole("button", { name: "Active (draft and published)" }));
    expect(screen.getByRole("link", { name: "Open Draft" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Open Old" })).toBeNull();
    expect(new URL(window.location.href).searchParams.has("status")).toBe(false);
  });

  it("opens the archive from an otherwise empty published catalog", async () => {
    serve([workflow("Old", "archived")]);
    render(<WorkflowsPage />, { wrapper });
    await userEvent.click(await screen.findByRole("button", { name: "Archived" }));
    expect(screen.getByRole("link", { name: "Open Old" })).toBeVisible();
    expect(new URL(window.location.href).searchParams.get("status")).toBe("archived");
  });

  it("keeps project selection, search, filters and fullscreen independently available in the catalog toolbar", async () => {
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });
    const search = screen.getByRole("textbox", { name: "Search workflows" });
    const projects = screen.getByRole("button", { name: "Projects" });
    const filters = screen.getByRole("button", { name: /^Filters/ });
    const fullscreen = screen.getByRole("button", { name: "Full screen" });
    for (const control of [search, projects, filters, fullscreen]) expect(control).toBeVisible();
    expect(projects.contains(search)).toBe(false);
    expect(filters.contains(fullscreen)).toBe(false);
    await userEvent.type(search, "Live");
    expect(screen.getByRole("link", { name: "Open Live" })).toBeVisible();
    await userEvent.click(filters);
    expect(filters).toHaveAttribute("aria-expanded", "true");
    const panelId = filters.getAttribute("aria-controls");
    const panel = document.getElementById(panelId ?? "");
    expect(panel).not.toBeNull();
    expect(within(panel!).getByRole("combobox", { name: "Sort workflows" })).toBeVisible();
    expect(fullscreen).toBeVisible();
    await userEvent.click(fullscreen);
    expect(screen.getByRole("dialog", { name: "Workflows" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Exit full screen" }));
    expect(screen.queryByRole("dialog", { name: "Workflows" })).toBeNull();
  });
  it("narrows to one status when one is chosen", async () => {
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });

    await userEvent.click(screen.getByRole("button", { name: "Drafts" }));

    expect(screen.getByRole("link", { name: "Open Draft" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Live" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open Old" })).toBeNull();
  });

  it("shows the tagged product phases together in stage order ahead of other workflows", async () => {
    const phase = (name: string) => ({
      ...workflow(name, "published"),
      tags: ["product-approval"],
    });
    const phases = ["01 Intake", "02 Playtest", "03 Initiation package", "04 PRD and kickoff"];
    serve([workflow("Utility", "published"), ...[...phases].reverse().map(phase)]);
    render(<WorkflowsPage />, { wrapper });

    const product = await screen.findByRole("region", { name: "Product approval" });
    const other = screen.getByRole("region", { name: "Other workflows" });
    expect(
      within(product)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(phases);
    expect(product.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(other).getByRole("link", { name: "Open Utility" })).toBeVisible();
    expect(apiClient.get).not.toHaveBeenCalledWith("/projects/flow/workflow-bindings");
  });

  it("offers create and duplicate to a caller who may create", async () => {
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });

    expect(screen.getByRole("button", { name: "New workflow" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Duplicate Live" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Duplicate Draft" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Duplicate Old" })).toBeNull();
  });

  it("loads the list and opens Import on plain HTTP without randomUUID", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    try {
      render(<WorkflowsPage />, { wrapper });
      await screen.findByRole("link", { name: "Open Live" });

      await userEvent.click(screen.getByRole("button", { name: "Import" }));

      expect(await screen.findByRole("dialog", { name: "Import workflow" })).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hides both creation controls from a caller who may only view", async () => {
    // Grants view (so the list still loads) but not create.
    perms.can = (permission: string) => permission === "workflows:view";
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });

    expect(screen.queryByRole("button", { name: "New workflow" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workflow templates" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Import" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Duplicate / })).toBeNull();
  });

  it("does not fetch the list for a caller without workflows:view", async () => {
    perms.can = () => false;
    render(<WorkflowsPage />, { wrapper });

    // The status filter always renders; the list query, gated on view, never runs.
    await waitFor(() =>
      expect(screen.getByRole("navigation", { name: "Filter by status" })).toBeInTheDocument(),
    );
    expect(apiClient.get).not.toHaveBeenCalledWith("/workflows");
  });

  it("leaves creating a first workflow to the header, only for a caller who may create", async () => {
    serve([]);
    const { unmount } = render(<WorkflowsPage />, { wrapper });
    await screen.findByText("No workflows yet");
    // The header offers both ways in; the empty catalog does not repeat them.
    expect(screen.getAllByRole("button", { name: "New workflow" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Workflow templates" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "New workflow" }));
    expect(await screen.findByText("How does it start?")).toBeInTheDocument();
    unmount();

    perms.can = (permission: string) => permission === "workflows:view";
    render(<WorkflowsPage />, { wrapper });
    await screen.findByText("No workflows yet");
    expect(screen.queryByRole("button", { name: "New workflow" })).toBeNull();
  });

  it("opens named creation and keeps templates in their own library", async () => {
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Live" });

    await userEvent.click(screen.getByRole("button", { name: "New workflow" }));

    expect(await screen.findByText("How does it start?")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Everyone/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Workflow templates" }));
    await userEvent.click(screen.getByRole("button", { name: /Examples/ }));
    expect(screen.getByText("Two-step sequence")).toBeInTheDocument();
  });
});

describe("the workflows list past one page", () => {
  // A page of drafts and, last of all, one published workflow — so the published
  // one lands beyond the first page. This is the exact shape #1787 got wrong: the
  // registry only ever showed the first page, and a status filter over it
  // reported "no matches" for a match that was never on screen.
  const MANY: WorkflowRead[] = [
    ...Array.from({ length: TEST_PAGE + 1 }, (_, i) => workflow(`Draft ${i + 1}`, "draft")),
    workflow("FindMe", "published"),
  ];

  beforeEach(() => serve(MANY));

  it("reaches a workflow on a later page through the pager", async () => {
    params = new URLSearchParams("status=all");
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Draft 1" });

    // The last row is not on the first page.
    expect(screen.queryByRole("link", { name: "Open FindMe" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(await screen.findByRole("link", { name: "Open FindMe" })).toBeInTheDocument();
  });

  it("finds a status match that is not on the first page", async () => {
    params = new URLSearchParams("status=all");
    render(<WorkflowsPage />, { wrapper });
    await screen.findByRole("link", { name: "Open Draft 1" });

    // Filtering to Published surfaces the one match even though it sat past the
    // first page — the false negative Codex flagged, now fixed by filtering the
    // whole walked registry rather than one page of it.
    await userEvent.click(screen.getByRole("button", { name: "Published" }));

    expect(await screen.findByRole("link", { name: "Open FindMe" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Draft 1" })).toBeNull();
  });

  describe("finding one", () => {
    const tagged = (name: string, tags: string[], updated: string, created: string) => ({
      ...workflow(name, "published"),
      tags,
      updated_at: updated,
      created_at: created,
      description: `${name} automation`,
    });
    const ROWS = [
      tagged("Beta", ["sales"], "2026-09-03T00:00:00Z", "2026-01-01T00:00:00Z"),
      tagged("Alpha", ["ops"], "2026-09-01T00:00:00Z", "2026-03-01T00:00:00Z"),
      tagged("Gamma", ["sales", "nightly"], "2026-09-02T00:00:00Z", "2026-02-01T00:00:00Z"),
    ];
    const order = () =>
      screen
        .getAllByRole("link", { name: /^Open / })
        .map((link) => link.getAttribute("aria-label"));

    it("searches by name, description or tag, starting from the URL", async () => {
      serve(ROWS);
      params = new URLSearchParams("q=night");
      render(<WorkflowsPage />, { wrapper });

      expect(await screen.findByRole("link", { name: "Open Gamma" })).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Open Beta" })).toBeNull();

      await userEvent.clear(screen.getByPlaceholderText("Search workflows"));
      await userEvent.type(screen.getByPlaceholderText("Search workflows"), "alpha auto");
      expect(order()).toEqual(["Open Alpha"]);
      expect(new URL(window.location.href).searchParams.get("q")).toBe("alpha auto");
    });

    it("explains how to recover when a keyword alone hides every workflow", async () => {
      serve(ROWS);
      params = new URLSearchParams("q=absent");
      render(<WorkflowsPage />, { wrapper });

      expect(await screen.findByText("Change or clear the filters.")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
      await screen.findByRole("link", { name: "Open Beta" });
      expect(order()).toHaveLength(ROWS.length);
    });

    it("sorts by last edit, by name or by the newest", async () => {
      serve(ROWS);
      render(<WorkflowsPage />, { wrapper });
      await screen.findByRole("link", { name: "Open Beta" });
      expect(order()).toEqual(["Open Beta", "Open Gamma", "Open Alpha"]);

      await showFilters();
      await userEvent.click(screen.getByRole("combobox", { name: "Sort workflows" }));
      await userEvent.click(screen.getByRole("option", { name: "Name" }));
      expect(order()).toEqual(["Open Alpha", "Open Beta", "Open Gamma"]);

      await showFilters();
      await userEvent.click(screen.getByRole("combobox", { name: "Sort workflows" }));
      await userEvent.click(screen.getByRole("option", { name: "Newest" }));
      expect(order()).toEqual(["Open Alpha", "Open Gamma", "Open Beta"]);
      expect(new URL(window.location.href).searchParams.get("sort")).toBe("created");

      await showFilters();
      await userEvent.click(screen.getByRole("combobox", { name: "Sort workflows" }));
      await userEvent.click(screen.getByRole("option", { name: "Last edited" }));
      expect(new URL(window.location.href).searchParams.get("sort")).toBeNull();
    });

    it("narrows to a tag, then clears an empty keyword without changing the status", async () => {
      serve(ROWS);
      params = new URLSearchParams({ status: "published", q: "no match" });
      render(<WorkflowsPage />, { wrapper });
      await userEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
      await screen.findByRole("link", { name: "Open Beta" });
      expect(screen.getByRole("button", { name: "Published" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      await showFilters();
      await userEvent.click(screen.getByRole("combobox", { name: "Filter by tag" }));
      await userEvent.click(screen.getByRole("option", { name: "sales" }));
      expect(order()).toEqual(["Open Beta", "Open Gamma"]);

      await showFilters();
      await userEvent.click(screen.getByRole("combobox", { name: "Filter by tag" }));
      await userEvent.click(screen.getByRole("option", { name: "All tags" }));
      expect(order()).toHaveLength(3);
    });

    it("offers no tag filter where no workflow is tagged", async () => {
      serve(WORKFLOWS);
      render(<WorkflowsPage />, { wrapper });
      await screen.findByRole("link", { name: "Open Live" });
      expect(screen.queryByRole("combobox", { name: "Filter by tag" })).toBeNull();
    });
  });

  describe("looking after one", () => {
    it("archives, restores and deletes from a card's menu", async () => {
      params = new URLSearchParams("status=all");
      serve(WORKFLOWS);
      vi.mocked(apiClient.post).mockResolvedValue({
        ...workflow("Live", "archived"),
        can_edit: false,
        draft_graph: null,
      });
      vi.mocked(apiClient.delete).mockResolvedValue(undefined);
      render(<WorkflowsPage />, { wrapper });
      await screen.findByRole("link", { name: "Open Live" });

      await userEvent.click(screen.getByRole("button", { name: "More for Live" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
      await waitFor(() =>
        expect(apiClient.post).toHaveBeenCalledWith("/workflows/Live-id/archive"),
      );

      await userEvent.click(screen.getByRole("button", { name: "More for Old" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Restore" }));
      await waitFor(() =>
        expect(apiClient.post).toHaveBeenCalledWith("/workflows/Old-id/unarchive"),
      );

      await userEvent.click(screen.getByRole("button", { name: "More for Old" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      await userEvent.click(screen.getByRole("button", { name: "Delete" }));
      await waitFor(() => expect(apiClient.delete).toHaveBeenCalledWith("/workflows/Old-id"));
    });

    it("keeps history and launch permissions separate from definition management", async () => {
      serve(WORKFLOWS);
      perms.can = (permission) => permission !== "workflows:edit";
      render(<WorkflowsPage />, { wrapper });
      await screen.findByRole("link", { name: "Open Live" });
      await userEvent.click(screen.getByRole("button", { name: "More for Live" }));
      expect(screen.getByRole("menuitem", { name: "Runs of Live" })).toHaveAttribute(
        "href",
        "/workflows/Live-id/runs",
      );
      expect(
        screen.getByRole("menuitem", { name: "Run the published version of Live" }),
      ).toHaveAttribute("href", "/workflows/Live-id/runs?start=published");
      expect(screen.queryByRole("menuitem", { name: "Archive" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Restore" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
    });
  });
});
