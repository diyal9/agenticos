import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { qk } from "@/lib/query-keys";
import { RunHandoff } from "./run-handoff";
import { getWorkflowRunGraph, listWorkflowRunNodes } from "@/lib/workflows/runs-api";

const language = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>();
  const messages: import("next-intl").AbstractIntlMessages = (await import("@/../messages/en.json"))
    .default;
  return {
    ...actual,
    useLocale: () => language.locale,
    useTranslations: (namespace?: string) =>
      actual.createTranslator({ locale: "en", messages, namespace }),
  };
});
beforeEach(() => {
  language.locale = "en";
});
vi.mock("@/lib/workflows/runs-api", () => ({
  getWorkflowRunGraph: vi.fn(),
  listWorkflowRunNodes: vi.fn(),
}));

it("loads a live run and shows who handles each kind of open step", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ids = ["approval", "attention", "question", "auto", "idle", "orphan"];
  vi.mocked(getWorkflowRunGraph).mockResolvedValue({
    nodes: ids.slice(0, -1).map((id) => ({ id, definition_id: id })),
  } as Awaited<ReturnType<typeof getWorkflowRunGraph>>);
  vi.mocked(listWorkflowRunNodes).mockResolvedValue({
    items: ids.map((id, i) => ({
      id,
      node_instance_id: id,
      status: ["waiting", "needs_attention", "waiting", "running", "waiting", "running"][i],
      ...(i === 0 ? { approval: { status: "pending" } } : {}),
      ...(i === 2 ? { waiting_reason: "user_input" } : {}),
    })),
  } as Awaited<ReturnType<typeof listWorkflowRunNodes>>);
  render(
    <QueryClientProvider client={client}>
      <RunHandoff runId="live" status="running" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Next · Assigned approver")).toBeVisible();
  for (const name of ["Workflow operator", "Requested participant", "Workflow engine"]) {
    expect(screen.getByText("Next · " + name)).toBeVisible();
  }
  expect(screen.getByText("Current step · idle")).toBeVisible();
  expect(screen.queryByText("Current step · orphan")).toBeNull();
});

it("shows the live step and its pending approvers, and clears them after completion", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.workflows.runGraph("one"), {
    nodes: [
      { id: "done", label: "Validate build" },
      { id: "review", label: "Choose the release" },
    ],
  });
  client.setQueryData(qk.workflows.runNodes("one"), {
    items: [
      { id: "1", node_instance_id: "done", status: "succeeded" },
      {
        id: "2",
        node_instance_id: "review",
        status: "waiting",
        approval: { status: "pending", pending_assignees: ["Release producer"] },
      },
    ],
  });
  const view = render(<RunHandoff runId="one" status="waiting_approval" />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(screen.getByText("Current step · Choose the release")).toBeVisible();
  expect(screen.getByText("Next · Release producer")).toBeVisible();
  expect(screen.queryByText(/Validate build/)).toBeNull();
  view.rerender(<RunHandoff runId="one" status="waiting_approval" projectRun />);
  expect(
    screen.getByText("This run is waiting for Release producer to decide on “Choose the release”."),
  ).toBeVisible();
  view.rerender(<RunHandoff runId="one" status="succeeded" />);
  expect(screen.queryByText(/Release producer/)).toBeNull();
});

it("shows only the active step in compact mode, uses its definition name, and hides an unmatched step", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.workflows.runGraph("compact"), {
    nodes: [
      { id: "named", label: "Review prototype", definition_id: "human.approval" },
      { id: "unnamed", label: "", definition_id: "agent.run" },
    ],
  });
  client.setQueryData(qk.workflows.runNodes("compact"), {
    items: [{ id: "n1", node_instance_id: "named", status: "running" }],
  });
  const view = render(<RunHandoff runId="compact" status="running" compact />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(screen.getByText("Review prototype")).toBeVisible();
  expect(screen.queryByText(/Next ·/)).toBeNull();
  view.unmount();

  client.setQueryData(qk.workflows.runNodes("compact"), {
    items: [{ id: "n2", node_instance_id: "unnamed", status: "waiting" }],
  });
  const fallback = render(<RunHandoff runId="compact" status="running" compact />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(screen.getByText("agent.run")).toBeVisible();
  fallback.unmount();

  client.setQueryData(qk.workflows.runNodes("compact"), {
    items: [{ id: "n3", node_instance_id: "removed", status: "waiting" }],
  });
  const missing = render(<RunHandoff runId="compact" status="running" compact />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(missing.container).toBeEmptyDOMElement();
});

it.each(["en", "zh"])("names pending project approvers using the %s list separator", (locale) => {
  language.locale = locale;
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.workflows.runGraph("owners"), {
    nodes: [{ id: "review", definition_id: "human.approval" }],
  });
  client.setQueryData(qk.workflows.runNodes("owners"), {
    items: [
      {
        id: "review-run",
        node_instance_id: "review",
        status: "waiting",
        approval: { status: "pending", pending_assignees: ["Producer", "QA"] },
      },
    ],
  });
  render(
    <QueryClientProvider client={client}>
      <RunHandoff runId="owners" status="waiting_approval" projectRun />
    </QueryClientProvider>,
  );
  const owners = locale === "zh" ? "Producer、QA" : "Producer, QA";
  expect(
    screen.getByText("This run is waiting for " + owners + " to decide on “human.approval”."),
  ).toBeVisible();
});

it("requests a participant for a run waiting for user input without a step-level reason", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(qk.workflows.runGraph("question"), {
    nodes: [{ id: "question", label: "Supply the missing brief" }],
  });
  client.setQueryData(qk.workflows.runNodes("question"), {
    items: [{ id: "question-run", node_instance_id: "question", status: "waiting" }],
  });
  render(<RunHandoff runId="question" status="waiting_for_user" />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  expect(screen.getByText("Current step · Supply the missing brief")).toBeVisible();
  expect(screen.getByText("Next · Requested participant")).toBeVisible();
});
