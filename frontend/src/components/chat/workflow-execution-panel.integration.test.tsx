import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { apiClient, ApiError } from "@/lib/api-client";
import { qk } from "@/lib/query-keys";
import type { WorkflowApprovalRead, WorkflowRunRead } from "@/lib/workflows/types";
import { useBrowserPanelStore } from "@/stores/browser-panel-store";
import { useSourcesPanelStore } from "@/stores/sources-panel-store";
import { useOrgStore } from "@/stores/org-store";
import { useTenantId } from "@/hooks/use-organizations";
import { MainChatContext } from "./main-chat-context";
import { ChatWorkspaceProvider, useRequiredChatWorkspace } from "./chat-workspace-context";
import { WorkflowRunCard } from "./workflow-run-card";
import { WorkflowExecutionPanel } from "./workflow-execution-panel";

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return { ...actual, apiClient: { ...actual.apiClient, get: vi.fn(), post: vi.fn() } };
});
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const approval: WorkflowApprovalRead = {
  id: "approval-1",
  workflow_id: "wf",
  workflow_name: "Playtest feedback",
  workflow_run_id: "one",
  node_run_id: "node",
  title: "Accept this feedback list?",
  details: null,
  approver_user_ids: [],
  status: "pending",
  expires_at: null,
  decided_by_user_id: null,
  decided_at: null,
  note: null,
  created_at: "2026-12-10T01:00:00Z",
  editable: false,
  proposal: null,
  proposal_format: "text",
  proposal_label: null,
  final: null,
  edited: false,
  choices: [],
  choice: null,
  can_decide: true,
};

function savedRun(id: string, overrides: Partial<WorkflowRunRead> = {}): WorkflowRunRead {
  return {
    id,
    workflow_id: "wf",
    workflow_version_id: "version",
    mode: "real",
    status: "succeeded",
    triggered_by: "chat",
    budget_limit: null,
    spent_cost: 0,
    cost_is_partial: false,
    deadline_at: null,
    paused_reason: null,
    error: null,
    output: { text: `Result ${id}` },
    root_run_id: id,
    causation_run_id: null,
    retry_of_run_id: null,
    depth: 0,
    can_cancel: true,
    started_at: null,
    ended_at: null,
    created_at: null,
    ...overrides,
  };
}

function Controls() {
  const workspace = useRequiredChatWorkspace();
  return <button onClick={() => workspace.openPanel("files")}>Open files</button>;
}

function Shell({
  client,
  conversationId = "conversation",
  children,
}: {
  client: QueryClient;
  conversationId?: string;
  children?: ReactNode;
}) {
  return (
    <QueryClientProvider client={client}>
      <MainChatContext.Provider value>
        <ExecutionWorkspace conversationId={conversationId}>{children}</ExecutionWorkspace>
      </MainChatContext.Provider>
    </QueryClientProvider>
  );
}

function ExecutionWorkspace({
  conversationId,
  children,
}: {
  conversationId: string;
  children?: ReactNode;
}) {
  const tenantId = useTenantId();
  return (
    <ChatWorkspaceProvider shared conversationId={conversationId} tenantId={tenantId}>
      <Controls />
      {["one", "two"].map((id) => (
        <WorkflowRunCard
          key={id}
          run={{
            runId: id,
            workflowId: "wf",
            workflowName: `Playtest ${id}`,
            status: "succeeded",
            error: null,
          }}
        />
      ))}
      <WorkflowExecutionPanel />
      {children}
    </ChatWorkspaceProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/chat?id=conversation");
  useOrgStore.setState({ activeOrgId: "org-a" });
  useBrowserPanelStore.setState({ openCallId: null });
  useSourcesPanelStore.getState().close();
  vi.mocked(apiClient.get).mockImplementation((url) => {
    if (url === "/orgs")
      return Promise.resolve({ items: [{ id: "org-a", is_default: true }, { id: "org-b" }] });
    if (url === "/me/permissions")
      return Promise.resolve({ permissions: [{ permission: "approvals:decide" }] });
    if (url.endsWith("/graph"))
      return Promise.resolve({ graph: { nodes: [], edges: [], bindings: [], scopes: [] } });
    if (url.endsWith("/questions")) return Promise.resolve([]);
    if (
      url.endsWith("/nodes") ||
      url.endsWith("/files") ||
      url.includes("/logs") ||
      url === "/workflow-approvals"
    )
      return Promise.resolve({ items: [], total: 0 });
    return Promise.resolve(savedRun(url.split("/").at(-1)!));
  });
});

it("opens the chosen card in the single dock and switches between exact run ids", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<Shell client={client} />);
  const buttons = screen.getAllByRole("button", { name: "View execution" });
  await userEvent.click(buttons[0]!);
  let panel = screen.getByRole("tabpanel", { name: "Workflow execution" });
  expect(await within(panel).findByText("Result one", { selector: "p" })).toBeVisible();
  expect(window.location.search).toContain("workflowRun=one");
  expect(within(panel).getByRole("link", { name: "View its steps" })).toHaveAttribute(
    "href",
    "/workflows/wf/runs/one",
  );
  await userEvent.click(buttons[1]!);
  panel = screen.getByRole("tabpanel", { name: "Workflow execution" });
  expect(await within(panel).findByText("Result two", { selector: "p" })).toBeVisible();
  expect(within(panel).queryByText("Result one")).toBeNull();
  expect(window.location.search).toContain("workflowRun=two");
  expect(buttons[1]).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(screen.getByRole("tab", { name: "Files" }));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("restores a selected run after refresh with reads only and closes on Escape", async () => {
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  first.unmount();
  const freshClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<Shell client={freshClient} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("preserves a cold deep link as the default organization first becomes selected", async () => {
  useOrgStore.setState({ activeOrgId: null });
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<Shell client={client} />);
  act(() => useOrgStore.setState({ activeOrgId: "org-a" }));
  expect(window.location.search).toContain("workflowRun=one");
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("defers execution reads while the initial request tenant is unknown", async () => {
  useOrgStore.setState({ activeOrgId: null });
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const originalGet = vi.mocked(apiClient.get).getMockImplementation()!;
  vi.mocked(apiClient.get).mockImplementation((url, options) =>
    url === "/orgs" ? new Promise(() => {}) : originalGet(url, options),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<Shell client={client} />);
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(
    vi.mocked(apiClient.get).mock.calls.some(([url]) => url.startsWith("/workflow-runs/")),
  ).toBe(false);
  expect(window.location.search).toContain("workflowRun=one");
  act(() => useOrgStore.setState({ activeOrgId: "org-a" }));
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("clears a run when an unselected but known fallback tenant is replaced by another organization", async () => {
  useOrgStore.setState({ activeOrgId: null });
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.organizations.list(), [
    { id: "org-a", is_default: true },
    { id: "org-b" },
  ]);
  render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  act(() => useOrgStore.setState({ activeOrgId: "org-b" }));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(screen.queryByText("Result one", { selector: "p" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
});

it("clears an explicit organization selection even when null would fall back to the same tenant", async () => {
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(qk.organizations.list(), [{ id: "org-a", is_default: true }]);
  render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  act(() => useOrgStore.setState({ activeOrgId: null }));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(screen.queryByText("Result one", { selector: "p" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
  act(() => useOrgStore.setState({ activeOrgId: "org-b" }));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
});

it("keeps a source-conversation deep link when the previous citation pane was still open", async () => {
  useSourcesPanelStore.getState().open([]);
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  expect(window.location.search).toContain("workflowRun=one");
  expect(useSourcesPanelStore.getState().isOpen).toBe(false);
  act(() => useSourcesPanelStore.getState().open([]));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("does not carry execution data into another conversation or organization", async () => {
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  window.history.replaceState({}, "", "/chat?id=other");
  view.rerender(<Shell client={client} conversationId="other" />);
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  await userEvent.click(screen.getAllByRole("button", { name: "View execution" })[1]!);
  expect(await screen.findByText("Result two", { selector: "p" })).toBeVisible();
  act(() => useOrgStore.setState({ activeOrgId: "org-b" }));
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(window.location.search).not.toContain("workflowRun");
});

it("follows a source-conversation link to its exact run and removes the panel when the URL selection is cleared", async () => {
  window.history.replaceState({}, "", "/chat?id=conversation&workflowRun=one");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<Shell client={client} />);
  expect(await screen.findByText("Result one", { selector: "p" })).toBeVisible();
  window.history.replaceState({}, "", "/chat?id=other&workflowRun=two");
  view.rerender(<Shell client={client} conversationId="other" />);
  expect(await screen.findByText("Result two", { selector: "p" })).toBeVisible();
  expect(screen.queryByText("Result one", { selector: "p" })).toBeNull();
  window.history.replaceState({}, "", "/chat?id=other");
  view.rerender(<Shell client={client} conversationId="other" />);
  expect(screen.queryByRole("tabpanel", { name: "Workflow execution" })).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("shows an unavailable run as a refusal with read retry, never as an empty success", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(apiClient.get).mockRejectedValue(new ApiError(404, "Run is not available"));
  render(<Shell client={client} />);
  await userEvent.click(screen.getAllByRole("button", { name: "View execution" })[0]!);
  const panel = screen.getByRole("tabpanel", { name: "Workflow execution" });
  expect(await within(panel).findByRole("alert")).toBeVisible();
  vi.mocked(apiClient.get).mockResolvedValue(savedRun("one"));
  await userEvent.click(within(panel).getByRole("button", { name: "Read again" }));
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("retains the native run's failure diagnosis through the shared envelope reader", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const originalGet = vi.mocked(apiClient.get).getMockImplementation()!;
  vi.mocked(apiClient.get).mockImplementation((url, options) => {
    if (url === "/workflow-runs/one")
      return Promise.resolve(
        savedRun("one", {
          status: "failed",
          output: null,
          error: { code: "INPUT_INVALID", message: "Input field notes is required" },
        }),
      );
    return originalGet(url, options);
  });
  render(<Shell client={client} />);
  await userEvent.click(screen.getAllByRole("button", { name: "View execution" })[0]!);
  expect(await screen.findByRole("alert")).toHaveTextContent("Input field notes is required");
  expect(apiClient.post).not.toHaveBeenCalled();
});

it.each([true, false])(
  "decides the existing assigned approval with queue permission %s and refreshes the same run",
  async (queuePermission) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      qk.workflows.run("one"),
      savedRun("one", { status: "waiting_approval", output: null }),
    );
    const originalGet = vi.mocked(apiClient.get).getMockImplementation()!;
    let decided = false;
    vi.mocked(apiClient.get).mockImplementation((url, options) => {
      if (url === "/me/permissions")
        return Promise.resolve({
          permissions: queuePermission ? [{ permission: "approvals:decide" }] : [],
        });
      if (url === "/workflow-runs/one/graph")
        return Promise.resolve({
          graph: {
            nodes: [{ id: "approval-node", label: "Producer confirmation" }],
            edges: [],
            bindings: [],
            scopes: [],
          },
        });
      if (url === "/workflow-runs/one/nodes")
        return Promise.resolve({
          items: [
            {
              id: "node",
              node_instance_id: "approval-node",
              status: "waiting",
              waiting_reason: "approval",
              scope_path: [],
              started_at: "2026-12-10T01:00:00Z",
              ended_at: null,
              approval: { status: "pending", pending_assignees: ["Producer"] },
            },
          ],
          total: 1,
        });
      if (url === "/workflow-runs/one")
        return Promise.resolve(
          savedRun("one", {
            status: decided ? "succeeded" : "waiting_approval",
            output: decided ? { text: "Accepted feedback" } : null,
          }),
        );
      if (url === "/workflow-approvals")
        return Promise.resolve({
          items: [{ ...approval, status: decided ? "approved" : "pending" }],
          total: 1,
        });
      return originalGet(url, options);
    });
    vi.mocked(apiClient.post).mockImplementation(() => {
      decided = true;
      return Promise.resolve({ ...approval, status: "approved" });
    });
    render(<Shell client={client} />);
    await userEvent.click(screen.getAllByRole("button", { name: "View execution" })[0]!);
    expect(await screen.findByText("Current step · Producer confirmation")).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/workflow-approvals/approval-1", {
        approved: true,
      }),
    );
    expect(await screen.findByText("Accepted feedback", { selector: "p" })).toBeVisible();
    expect(window.location.search).toContain("workflowRun=one");
  },
);
