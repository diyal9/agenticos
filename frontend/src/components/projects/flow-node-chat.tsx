"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { ChatContainer } from "@/components/chat/chat-container";
import { EmbeddedChatContext, type EmbeddedDraft } from "@/components/chat/embedded-chat-context";
import { Button } from "@/components/ui";
import { useConversations } from "@/hooks/use-conversations";
import type { FlowNode, DeliverableVersion } from "@/lib/project-flow-api";
import { ChatScope, useConversationStore } from "@/stores";

type Props = {
  node: FlowNode;
  agentId: string | null;
  draft: EmbeddedDraft;
  canUse: boolean;
  onRegister?: (messageId: string) => void;
  onPreview: (version: DeliverableVersion) => void;
  target: { id: string; visit: number } | null;
};

export function FlowNodeChat(props: Props) {
  if (!props.node.conversation_id) return null;
  return (
    <ChatScope key={props.node.conversation_id} agentId={props.agentId}>
      <Discussion {...props} conversationId={props.node.conversation_id} />
    </ChatScope>
  );
}

function Discussion({
  node,
  conversationId,
  draft,
  canUse,
  onRegister,
  onPreview,
  target,
}: Props & { conversationId: string }) {
  const t = useTranslations("projects.production");
  const { selectConversation, loadEarlierMessages, hasEarlierMessages, isLoadingEarlier } =
    useConversations();
  const current = useConversationStore((s) => s.currentConversationId);
  const messages = useConversationStore((s) => s.currentMessages);
  const loading = useConversationStore((s) => s.isLoading);
  const problem = useConversationStore((s) => s.error);
  const region = useRef<HTMLDivElement>(null);
  const lastPage = useRef("");
  useEffect(() => {
    if (current !== conversationId) void selectConversation(conversationId);
  }, [current, conversationId, selectConversation]);

  useEffect(() => {
    if (!target || current !== conversationId || loading || isLoadingEarlier) return;
    const row = region.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(target.id)}"]`,
    );
    if (row) {
      row.tabIndex = -1;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
      return;
    }
    const page = `${target.visit}/${messages[0]?.id}`;
    if (hasEarlierMessages && lastPage.current !== page) {
      lastPage.current = page;
      void loadEarlierMessages();
    }
  }, [
    target,
    current,
    conversationId,
    loading,
    messages,
    isLoadingEarlier,
    hasEarlierMessages,
    loadEarlierMessages,
  ]);

  return (
    <div
      ref={region}
      className="relative h-[clamp(23rem,53vh,42rem)] min-w-0 overflow-hidden rounded-lg border"
    >
      {problem ? (
        <div role="alert" className="p-4 text-sm">
          {problem}
          <Button variant="outline" onClick={() => void selectConversation(conversationId)}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <EmbeddedChatContext.Provider
          value={{
            draft,
            canWrite: canUse,
            milestoneKey: node.key,
            messageActions: (id) => {
              // Local streaming turns acquire stable identifiers when the transcript is saved.
              if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id)) return null;
              return (
                <div className="mt-1 flex flex-wrap gap-1">
                  {node.deliverables
                    .filter((v) => v.source_message_id === id)
                    .map((v) => (
                      <Button key={v.id} size="sm" variant="outline" onClick={() => onPreview(v)}>
                        {v.legacy_whole_node
                          ? t("legacyItem")
                          : node.required_outputs.includes(v.kind)
                            ? t(`items.${v.kind}`)
                            : v.kind}{" "}
                        · {v.version}
                      </Button>
                    ))}
                  {canUse && onRegister && (
                    <Button size="sm" variant="ghost" onClick={() => onRegister(id)}>
                      {t("citeMessage")}
                    </Button>
                  )}
                </div>
              );
            },
          }}
        >
          <ChatContainer
            requestedConversationId={conversationId}
            holdSending={current !== conversationId}
            emptyState={() => (
              <p className="text-muted-foreground p-4 text-sm">{t("firstMessage")}</p>
            )}
          />
        </EmbeddedChatContext.Provider>
      )}
    </div>
  );
}
