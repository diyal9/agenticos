"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Ellipsis, History, Search, SquareKanban } from "lucide-react";
import { useTranslations } from "next-intl";

import { ConversationList } from "@/components/chat/conversation-sidebar";
import {
  ConversationFilters,
  DEFAULT_SORT,
  splitSort,
  type ConversationSort,
} from "@/components/chat/conversation-filters";
import { CONTROL_FOCUS, SIDEBAR_ICON_ACTION } from "@/components/ui/control-styles";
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
const FOOTER_ACTION = `${CONTROL_FOCUS} text-muted-foreground hover:bg-foreground/5 hover:text-foreground touch:min-h-11 inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium outline-none transition-colors focus-visible:-outline-offset-2`;

interface SidebarRecentConversationsProps {
  children: ReactNode;
  collapsed: boolean;
  onNavigate?: () => void;
}

/** Puts the chat destination and its history in one navigation section. */
export function SidebarRecentConversations(props: SidebarRecentConversationsProps) {
  const tenant = useTenantId();
  return <RecentHistory key={tenant ?? "unselected"} {...props} />;
}

function RecentHistory({ children, collapsed, onNavigate }: SidebarRecentConversationsProps) {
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
  const foldLabel = t(open ? "collapseHistory" : "expandHistory");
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
      <div className="flex flex-col items-center gap-0.5">
        {children}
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
    <div data-conversation-sidebar="workspace" className="min-w-0 pb-0.5">
      <div
        className={cn(
          "touch:gap-0 flex min-w-0 items-center gap-0.5 rounded-lg",
          isChat && "bg-accent",
        )}
      >
        {children}
        <div className="touch:gap-0 touch:[&>*]:w-9 touch:[&>*]:after:content-none flex shrink-0 items-center gap-0.5">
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
            navigation
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                title={t("listOptions")}
                aria-label={t("listOptions")}
                className={SIDEBAR_ICON_ACTION}
              >
                <Ellipsis aria-hidden />
              </button>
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
          <button
            type="button"
            aria-label={foldLabel}
            title={foldLabel}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={SIDEBAR_ICON_ACTION}
          >
            <ChevronRight
              className={cn(
                "transition-transform motion-reduce:transition-none",
                open && "rotate-90",
              )}
              aria-hidden
            />
          </button>
        </div>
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
      {open && (
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center justify-end gap-x-1">
          {hasMore && !list.listLoading && !projectList.listLoading && !list.listError && (
            <button
              type="button"
              disabled={moreLoading}
              onClick={() => void more()}
              className={cn(FOOTER_ACTION, "me-auto disabled:opacity-50")}
            >
              {t("moreHistory")}
              <ChevronDown className="size-3 shrink-0" aria-hidden />
            </button>
          )}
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
  const iconOnly = search || collapsed;
  return (
    <Link
      href={historyHref(search ? "search" : "1", conversationId)}
      onClick={onNavigate}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={cn(
        iconOnly ? SIDEBAR_ICON_ACTION : FOOTER_ACTION,
        collapsed && "touch:size-11 size-9 [&_svg]:size-4",
      )}
    >
      {search ? <Search aria-hidden /> : collapsed ? <History aria-hidden /> : label}
    </Link>
  );
}

function historyHref(mode: "1" | "search", conversationId?: string | null): string {
  const params = new URLSearchParams();
  if (conversationId) params.set("id", conversationId);
  params.set("history", mode);
  return `${ROUTES.CHAT}?${params.toString()}`;
}
