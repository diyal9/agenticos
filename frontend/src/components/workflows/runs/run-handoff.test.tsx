import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { qk } from "@/lib/query-keys";
import { RunHandoff } from "./run-handoff";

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
