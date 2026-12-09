"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { useTranslations } from "next-intl";

import { SIDEBAR_NAV_LINK } from "@/components/ui/control-styles";
import { useProjectChats } from "@/hooks/use-projects";
import { stripLocale } from "@/lib/active-route";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";

const PREVIEW_SIZE = 4;

export function ProjectConversationLinks({
  projectId,
  onNavigate,
}: {
  projectId: string;
  onNavigate?: () => void;
}) {
  const t = useTranslations("chat.sidebar");
  const projects = useTranslations("projects");
  const common = useTranslations("common");
  const { chats, isLoading, error, hasMore, loadingMore, loadMore } = useProjectChats(projectId);
  const [visible, setVisible] = useState(PREVIEW_SIZE);
  const pathname = stripLocale(usePathname());
  const chatId = useSearchParams().get("id");
  const selectedId = pathname === ROUTES.CHAT ? chatId : null;
  const remaining = visible < chats.length || hasMore;

  return (
    <div className="border-border ms-4 mt-0.5 space-y-0.5 border-s ps-2">
      {isLoading && (
        <p role="status" className="text-muted-foreground px-2 py-2 text-xs">
          {common("loading")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-muted-foreground px-2 py-2 text-xs">
          {t("historyFailed")}
        </p>
      )}
      {!isLoading && !error && chats.length === 0 && (
        <p className="text-muted-foreground px-2 py-2 text-xs">{projects("noChatsYet")}</p>
      )}
      {chats.slice(0, visible).map((chat) => {
        const title = chat.title || t("untitled");
        return (
          <Link
            key={chat.id}
            href={`${ROUTES.CHAT}?id=${encodeURIComponent(chat.id)}`}
            onClick={onNavigate}
            aria-current={selectedId === chat.id ? "page" : undefined}
            title={title}
            className={cn(SIDEBAR_NAV_LINK, "min-w-0 gap-2 px-2")}
          >
            <MessageSquare className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {chat.unread && (
              <span
                className="bg-info size-1.5 shrink-0 rounded-full"
                role="img"
                aria-label={t("unread")}
              />
            )}
          </Link>
        );
      })}
      {remaining && (
        <button
          type="button"
          disabled={loadingMore}
          className={cn(
            SIDEBAR_NAV_LINK,
            "text-muted-foreground w-full px-2 text-start text-xs disabled:opacity-50",
          )}
          onClick={() => {
            setVisible((count) => count + PREVIEW_SIZE);
            if (chats.length < visible + PREVIEW_SIZE && hasMore) loadMore();
          }}
        >
          {t("moreHistory")}
        </button>
      )}
    </div>
  );
}
