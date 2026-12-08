"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { ChevronDown, Ellipsis, History, Search, SquareKanban } from "lucide-react";
import { useTranslations } from "next-intl";

import { ConversationList } from "@/components/chat/conversation-sidebar";
import {
  ConversationFilters,
  DEFAULT_SORT,
  splitSort,
  type ConversationSort,
} from "@/components/chat/conversation-filters";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  useLeaveSharedConversation,
  useSharedConversations,
} from "@/hooks/use-conversation-shares";
import { useConversations } from "@/hooks/use-conversations";
import { useConsoleRouter } from "@/hooks/use-console-router";
import { useTenantId } from "@/hooks/use-organizations";
import type { BoardColumn } from "@/hooks/use-conversation-board";
import { stripLocale } from "@/lib/active-route";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";

const PAGE = 8;

/** Reuses the full chat rows and bands in the global navigation. */
export function SidebarRecentConversations({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const tenant = useTenantId();
  return (
    <RecentHistory key={tenant ?? "unselected"} collapsed={collapsed} onNavigate={onNavigate} />
  );
}

function RecentHistory({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const t = useTranslations("chat.sidebar");
  const common = useTranslations("common");
  const isChat = stripLocale(usePathname()) === ROUTES.CHAT;
  const addressedId = useSearchParams().get("id");
  const historyConversationId = isChat ? addressedId : null;
  const router = useConsoleRouter();
  const [visible, setVisible] = useState(PAGE);
  const [view, setView] = useState<"active" | "archived">("active");
  const [agentId, setAgentId] = useState<string | null>(null);
  const [hideApi, setHideApi] = useState(true);
  const [sort, setSort] = useState<ConversationSort>(DEFAULT_SORT);
  const [workStatus, setWorkStatus] = useState<BoardColumn | null>(null);
  const [grouped, setGrouped] = useState(true);
  const [open, setOpen] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const moreBusy = useRef(false);
  const projectScope = grouped && view === "active" ? "exclude" : "include";
  const list = useConversations(
    {
      view,
      agentId,
      hideApi,
      workStatus,
      projectScope,
      favouritesFirst: grouped,
      ...splitSort(grouped ? sort : DEFAULT_SORT),
    },
    !collapsed,
  );
  const projectList = useConversations(
    {
      view,
      agentId,
      hideApi,
      workStatus,
      projectScope: "only",
      ...splitSort(sort),
    },
    !collapsed && view === "active" && grouped,
  );
  const shared = useSharedConversations(
    !collapsed && view === "active" && agentId === null && workStatus === null,
  );
  const leaveShared = useLeaveSharedConversation();
  const projectRows =
    view === "active" && grouped ? projectList.conversations.filter((row) => !!row.project_id) : [];
  const listedRows = [
    ...projectRows,
    ...list.conversations.filter((row) => !grouped || view !== "active" || !row.project_id),
  ];
  const seen = new Set(listedRows.map((row) => row.id));
  const allRows = [
    ...listedRows,
    ...(view === "active" ? shared.items.filter((row) => !seen.has(row.id)) : []),
  ].sort((a, b) => {
    if (grouped && a.is_favourite !== b.is_favourite) return a.is_favourite ? -1 : 1;
    const order = grouped ? sort : DEFAULT_SORT;
    if (order === "title:asc" || order === "title:desc") {
      const value = (a.title ?? "").localeCompare(b.title ?? "");
      return order === "title:asc" ? value : -value;
    }
    const field = order === "created_at:desc" ? "created_at" : "updated_at";
    const aTime = Date.parse(a[field] ?? a.created_at);
    const bTime = Date.parse(b[field] ?? b.created_at);
    return order === "updated_at:asc" ? aTime - bTime : bTime - aTime;
  });
  const rows = allRows.slice(0, visible);
  const sharedIds = new Set(shared.items.map((row) => row.id));
  const shownShared = rows.filter((row) => sharedIds.has(row.id));
  const shownListed = rows.filter((row) => !sharedIds.has(row.id));
  const hasMore =
    visible < allRows.length ||
    list.hasMore ||
    (grouped && view === "active" && projectList.hasMore);
  const change = (update: () => void) => {
    setVisible(PAGE);
    update();
  };
  const openConversation = (id: string) => {
    onNavigate?.();
    if (isChat) void list.selectConversation(id);
    else router.push(`${ROUTES.CHAT}?id=${encodeURIComponent(id)}`);
  };
  const more = async () => {
    if (moreBusy.current) return;
    moreBusy.current = true;
    setMoreLoading(true);
    try {
      if (visible >= allRows.length) {
        await Promise.all([
          list.hasMore ? list.fetchMoreConversations() : Promise.resolve(),
          grouped && view === "active" && projectList.hasMore
            ? projectList.fetchMoreConversations()
            : Promise.resolve(),
        ]);
      }
      setVisible((count) => count + PAGE);
    } finally {
      moreBusy.current = false;
      setMoreLoading(false);
    }
  };

  if (collapsed)
    return (
      <div className="flex flex-col items-center py-1">
        <HistoryLink
          search
          collapsed
          onNavigate={onNavigate}
          conversationId={historyConversationId}
        />
        <HistoryLink collapsed onNavigate={onNavigate} conversationId={historyConversationId} />
      </div>
    );

  return (
    <div data-conversation-sidebar="workspace" className="min-w-0 pb-2">
      <div className="flex items-center gap-0.5 px-3 py-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="text-muted-foreground hover:text-foreground flex min-w-0 flex-1 items-center gap-1 text-left text-xs font-medium"
        >
          <span className="truncate">{t("recentHistory")}</span>
          <ChevronDown
            className={cn("size-3.5 shrink-0 transition-transform", !open && "-rotate-90")}
            aria-hidden
          />
        </button>
        <HistoryLink search onNavigate={onNavigate} conversationId={historyConversationId} />
        <ConversationFilters
          agentId={agentId}
          onAgentChange={(value) => change(() => setAgentId(value))}
          sort={grouped ? sort : DEFAULT_SORT}
          sortDisabled={!grouped}
          onSortChange={(value) => change(() => setSort(value))}
          hideApi={hideApi}
          onHideApiChange={(value) => change(() => setHideApi(value))}
          workStatus={workStatus}
          onWorkStatusChange={(value) => change(() => setWorkStatus(value))}
          view={view}
          onViewChange={(value) => change(() => setView(value))}
          grouped={grouped}
          onGroupedChange={(value) => change(() => setGrouped(value))}
          compact
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label={t("listOptions")}>
              <Ellipsis className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link href={historyHref("1", historyConversationId)} onClick={onNavigate}>
                <History className="size-4" aria-hidden />
                {t("allHistory")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={ROUTES.CHAT_BOARD} onClick={onNavigate}>
                <SquareKanban className="size-4" aria-hidden />
                {t("board")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open && (list.listError || (grouped && view === "active" && projectList.listError)) && (
        <div role="alert" className="text-muted-foreground px-4 py-2 text-xs">
          {t("historyFailed")}{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => {
              if (list.listError) void list.retryList();
              if (projectList.listError) void projectList.retryList();
            }}
          >
            {common("retry")}
          </button>
        </div>
      )}
      {open && shared.failed && (
        <div role="alert" className="text-muted-foreground px-4 py-2 text-xs">
          {t("sharedFailed")}{" "}
          <button type="button" className="text-primary underline" onClick={shared.retry}>
            {common("retry")}
          </button>
        </div>
      )}
      {open && (
        <ConversationList
          embedded
          conversations={shownListed}
          total={list.total + (grouped && view === "active" ? projectList.total : 0)}
          view={view}
          onViewChange={(value) => change(() => setView(value))}
          isFiltered={agentId !== null || workStatus !== null}
          onClearFilters={() =>
            change(() => {
              setAgentId(null);
              setWorkStatus(null);
              setHideApi(true);
            })
          }
          currentConversationId={isChat ? (list.currentConversationId ?? addressedId) : null}
          isLoading={
            list.listLoading ||
            (grouped && view === "active" && projectList.listLoading) ||
            shared.isLoading
          }
          onSelect={openConversation}
          onDelete={(id) => void list.deleteConversation(id)}
          onArchive={(id) => void list.archiveConversation(id)}
          onUnarchive={(id) => void list.unarchiveConversation(id)}
          onFavourite={(id, favourite) => void list.setFavourite(id, favourite)}
          onRename={(id, title) => void list.renameConversation(id, title)}
          datedOrder={sort === DEFAULT_SORT}
          flat={!grouped}
          shared={shownShared}
          onLeaveShared={(id) => {
            void leaveShared(id).then((left) => {
              if (left && isChat && id === list.currentConversationId) void list.startNewChat();
            });
          }}
        />
      )}
      {open && hasMore && !list.listLoading && !projectList.listLoading && !list.listError && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={moreLoading}
          onClick={() => void more()}
          className="text-muted-foreground mx-3 mt-1 h-8 justify-start px-2 text-xs"
        >
          {t("moreHistory")}
        </Button>
      )}
      {open && (
        <div className="px-3 pt-1">
          <HistoryLink onNavigate={onNavigate} conversationId={historyConversationId} />
        </div>
      )}
    </div>
  );
}

function HistoryLink({
  search = false,
  collapsed = false,
  onNavigate,
  conversationId,
}: {
  search?: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
  conversationId?: string | null;
}) {
  const t = useTranslations("chat.sidebar");
  const label = t(search ? "searchLabel" : "allHistory");
  return (
    <Link
      href={historyHref(search ? "search" : "1", conversationId)}
      onClick={onNavigate}
      aria-label={collapsed || search ? label : undefined}
      title={collapsed || search ? label : undefined}
      className={cn(
        "text-muted-foreground hover:text-foreground hover:bg-foreground/5 flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs",
        search && "w-8 justify-center p-0",
        collapsed && "w-9 justify-center p-0",
      )}
    >
      {search ? (
        <Search className="size-4" aria-hidden />
      ) : (
        <History className="size-4" aria-hidden />
      )}
      {!search && !collapsed && label}
    </Link>
  );
}

function historyHref(mode: "1" | "search", conversationId?: string | null): string {
  const params = new URLSearchParams();
  if (conversationId) params.set("id", conversationId);
  params.set("history", mode);
  return `${ROUTES.CHAT}?${params.toString()}`;
}
