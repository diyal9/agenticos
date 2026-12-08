import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import type { PropsWithChildren, ReactNode } from "react";
import { useEmbeddedChat } from "@/components/chat/embedded-chat-context";
import { projectFlowApi, type FlowNode, type DeliverableVersion } from "@/lib/project-flow-api";
import { milestoneDiscussionHref } from "@/lib/project-flow-items";
import { FlowConversationRoute } from "./flow-conversation-route";
import { FlowNodeChat } from "./flow-node-chat";

const env = vi.hoisted(() => ({
  selectConversation: vi.fn(),
  loadEarlierMessages: vi.fn(),
  replace: vi.fn(),
  state: {
    currentConversationId: "c",
    currentMessages: [{ id: "last" }],
    isLoading: false,
    error: "",
  },
  hasEarlierMessages: true,
  isLoadingEarlier: false,
}));
vi.mock("@/stores", () => ({
  ChatScope: ({ children }: PropsWithChildren) => children,
  useConversationStore: <T,>(select: (state: typeof env.state) => T) => select(env.state),
}));
vi.mock("@/hooks/use-conversations", () => ({ useConversations: () => env }));
vi.mock("@/lib/locale-navigation", () => ({ useRouter: () => ({ replace: env.replace }) }));
vi.mock("@/components/chat/chat-container", () => ({
  ChatContainer: ({
    emptyState,
    holdSending,
  }: {
    emptyState: () => ReactNode;
    holdSending: boolean;
  }) => {
    const host = useEmbeddedChat();
    return (
      <>
        <span>{holdSending ? "loading chat" : "ready"}</span>
        {emptyState()}
        {env.state.currentMessages.map(({ id }) => (
          <div key={id} data-message-id={id}>
            {host?.messageActions(id)}
          </div>
        ))}
      </>
    );
  },
}));
const saved = "cb3bf229-d2a3-40f6-a705-919c18121e79";
const item: DeliverableVersion = {
  id: "v1",
  kind: "art_review",
  version: "RC1",
  reference_url: null,
  external_task_id: null,
  input_versions: {},
  created_at: "",
  summary: null,
  source_message_id: saved,
  legacy_whole_node: false,
  decisions: [],
};
const node: FlowNode = {
  id: "n",
  key: "review",
  conversation_id: "c",
  revision: 1,
  required_inputs: [],
  required_outputs: ["art_review"],
  deliverables: [item],
};
const props = {
  node,
  agentId: null,
  draft: { read: () => "draft", write: vi.fn() },
  canUse: true,
  onRegister: vi.fn(),
  onPreview: vi.fn(),
  target: null,
};
beforeEach(() => {
  vi.clearAllMocks();
  env.state.currentConversationId = "c";
  env.state.currentMessages = [{ id: "last" }];
  env.state.error = "";
});

it("opens the bound conversation, retries a failed load and cites only saved messages", () => {
  const { rerender, container } = render(
    <FlowNodeChat {...props} node={{ ...node, conversation_id: null }} />,
  );
  expect(container).toBeEmptyDOMElement();
  env.state.currentConversationId = "other";
  env.state.error = "offline";
  rerender(<FlowNodeChat {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }));
  expect(env.selectConversation).toHaveBeenCalledWith("c");
  env.state.error = "";
  rerender(<FlowNodeChat {...props} />);
  expect(screen.getByText("loading chat")).toBeVisible();
  env.state.currentConversationId = "c";
  env.state.currentMessages = [{ id: "last" }, { id: saved }];
  rerender(<FlowNodeChat {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /RC1/ }));
  expect(props.onPreview).toHaveBeenCalledWith(item);
  const cite = screen.getByRole("button", { name: "Register an output from this message" });
  fireEvent.click(cite);
  expect(props.onRegister).toHaveBeenCalledWith(saved);
  rerender(<FlowNodeChat {...props} canUse={false} />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

it("pages backwards once for a missing source and focuses its row when it arrives", () => {
  const target = { id: saved, visit: 1 };
  const { rerender, container } = render(<FlowNodeChat {...props} target={target} />);
  expect(env.loadEarlierMessages).toHaveBeenCalledTimes(1);
  rerender(<FlowNodeChat {...props} target={{ ...target }} />);
  expect(env.loadEarlierMessages).toHaveBeenCalledTimes(1);
  env.state.currentMessages = [{ id: saved }, ...env.state.currentMessages];
  rerender(<FlowNodeChat {...props} target={target} />);
  expect(container.querySelector('[data-message-id="' + saved + '"]')).toHaveFocus();
});

it("reopens only the project discussion named by the current deep link", async () => {
  const spy = vi.spyOn(projectFlowApi, "get").mockResolvedValue({
    id: "f",
    project_id: "p",
    template_key: "production",
    template_version: 1,
    nodes: [node],
  });
  const client = new QueryClient();
  const view = (
    <QueryClientProvider client={client}>
      <FlowConversationRoute projectId="p" conversationId="c" />
    </QueryClientProvider>
  );
  history.replaceState(null, "", "/chat?id=other");
  const first = render(view);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(spy).toHaveBeenCalledWith("p");
  expect(env.replace).not.toHaveBeenCalled();
  first.unmount();
  history.replaceState(null, "", "/chat?id=c");
  render(view);
  await waitFor(() =>
    expect(env.replace).toHaveBeenCalledWith(milestoneDiscussionHref("p", "review")),
  );
  history.replaceState(null, "", "/");
  spy.mockRestore();
  client.clear();
});
it("labels historical whole-node and custom outputs attached to a message", () => {
  env.state.currentMessages = [{ id: saved }];
  const archived = { ...item, id: "older", version: "Version 0", legacy_whole_node: true };
  const custom = { ...item, id: "custom", version: "Version 1", kind: "exported_summary" };
  render(<FlowNodeChat {...props} node={{ ...node, deliverables: [archived, custom] }} />);
  fireEvent.click(screen.getByRole("button", { name: /Earlier milestone delivery.*Version 0/ }));
  expect(props.onPreview).toHaveBeenCalledWith(archived);
  fireEvent.click(screen.getByRole("button", { name: /exported_summary.*Version 1/ }));
  expect(props.onPreview).toHaveBeenCalledWith(custom);
});
