import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { WORKFLOW_APPS } from "../apps";
import type { McpAppStep } from "../use-app-connections";
import { DEBUG_ECHO, graph, node } from "../validation/fixtures";
import type { OrgMcpConnectionRecord } from "@/lib/org-mcp-connections-api";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import { NodeWorkspaceSettings, WorkspaceConnection } from "./node-workspace-settings";

const app = vi.hoisted(() => ({ step: null as McpAppStep | null }));
vi.mock("../use-app-connections", () => ({ useMcpAppStep: () => app.step }));
vi.mock("./step-evals", async (original) => ({
  ...(await original<typeof import("./step-evals")>()),
  StepEvals: () => <p>Dedicated model evaluation</p>,
}));
afterEach(() => {
  app.step = null;
  useWorkflowEditorStore.getState().teardown();
});

it("keeps model evaluations reachable with debug permission", async () => {
  const selected = node("model", "ai.classify");
  const draft = graph({ entry: selected.id, nodes: [selected] });
  const definition = { ...DEBUG_ECHO, id: "ai.classify" };
  useWorkflowEditorStore.getState().seedGraph(draft);
  const view = render(
    <NodeWorkspaceSettings
      node={selected}
      graph={draft}
      definition={definition}
      catalog={[definition]}
      workflowId="wf"
      canDebug
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Evals" }));
  expect(screen.getByText("Dedicated model evaluation")).toBeVisible();
  view.rerender(
    <NodeWorkspaceSettings
      node={selected}
      graph={draft}
      definition={definition}
      catalog={[definition]}
      workflowId="wf"
      canDebug={false}
    />,
  );
  expect(screen.queryByRole("button", { name: "Evals" })).toBeNull();
});

it("keeps the app connection, raw tool and management link visible", () => {
  const view = render(<WorkspaceConnection config={{}} />);
  expect(view.container).toBeEmptyDOMElement();
  app.step = {
    app: WORKFLOW_APPS[0] as McpAppStep["app"],
    connection: {
      id: "c1",
      name: "gmail-dev",
      label: null,
      catalog_key: "google-workspace",
    } as OrgMcpConnectionRecord,
    tool: "draft_gmail_message",
  };
  view.rerender(<WorkspaceConnection config={{ connection_id: "c1", tool: app.step.tool }} />);
  expect(screen.getByText(/gmail-dev/)).toHaveTextContent("draft_gmail_message");
  expect(screen.getByRole("link")).toHaveAttribute("href", "/mcp-servers?server=google-workspace");
});
