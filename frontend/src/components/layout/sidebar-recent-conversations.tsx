"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { History, Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { ProjectAvatar } from "@/components/projects/project-avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { useConversations } from "@/hooks/use-conversations";
import { usePermissions } from "@/hooks/use-permissions";
import { useProjects } from "@/hooks/use-projects";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { Conversation } from "@/types";
import { Perm } from "@/types/permissions";

const SHOWN_PER_KIND = 5;

function conversationHref(id: string) {
  return `${ROUTES.CHAT}?id=${encodeURIComponent(id)}`;
}

/** Recent own threads live beside projects on every page. Full controls stay in the chat sheet. */
export function SidebarRecentConversations({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const t = useTranslations("chat.sidebar");
  const chat = useTranslations("chat");
  const common = useTranslations("common");
  const selectedId = useSearchParams().get("id");
  const { can } = usePermissions();
  const projectThreads = useConversations(
    { view: "active", projectScope: "only", hideApi: true, favouritesFirst: false },
    !collapsed,
  );
  const ordinaryThreads = useConversations(
    { view: "active", projectScope: "exclude", hideApi: true, favouritesFirst: false },
    !collapsed,
  );
  const { projects } = useProjects({ limit: 100, enabled: !collapsed && can(Perm.projectsView) });
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const grouped = new Map<string, Conversation[]>();
  for (const row of projectThreads.conversations.slice(0, SHOWN_PER_KIND)) {
    if (!row.project_id) continue;
    grouped.set(row.project_id, [...(grouped.get(row.project_id) ?? []), row]);
  }
  const ordinary = ordinaryThreads.conversations.slice(0, SHOWN_PER_KIND);
  const loading = projectThreads.listLoading || ordinaryThreads.listLoading;
  const failed = projectThreads.listError || ordinaryThreads.listError;

  return (
    <div className={cn("min-w-0", collapsed ? "flex flex-col items-center" : "pl-2")}>
      {!collapsed && (
        <div className="space-y-2 px-1 py-1">
          {loading ? (
            <div role="status" aria-label={t("loadingHistory")} className="space-y-2 py-1">
              {[1, 2, 3].map((number) => (
                <Skeleton key={number} className="h-7 w-full rounded-md" />
              ))}
            </div>
          ) : failed ? (
            <div role="alert" className="text-muted-foreground space-y-1 px-2 text-xs">
              <p>{t("historyFailed")}</p>
              <button
                type="button"
                className="text-primary underline underline-offset-2"
                onClick={() => {
                  if (projectThreads.listError) void projectThreads.retryList();
                  if (ordinaryThreads.listError) void ordinaryThreads.retryList();
                }}
              >
                {common("retry")}
              </button>
            </div>
          ) : grouped.size === 0 && ordinary.length === 0 ? (
            <p className="text-muted-foreground px-2 py-2 text-xs">{chat("noConversations")}</p>
          ) : (
            <>
              {[...grouped].map(([projectId, rows]) => {
                const name = projectNames.get(projectId) ?? t("unnamedProject");
                return (
                  <div key={projectId} className="space-y-0.5">
                    <p className="text-muted-foreground flex items-center gap-1.5 px-2 text-xs">
                      <ProjectAvatar name={name} />
                      <span className="truncate">{name}</span>
                    </p>
                    {rows.map((row) => (
                      <RecentRow
                        key={row.id}
                        row={row}
                        selected={selectedId === row.id}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </div>
                );
              })}
              {ordinary.length > 0 && (
                <div className="space-y-0.5">
                  <p className="text-muted-foreground px-2 text-xs">{t("recentOrdinary")}</p>
                  {ordinary.map((row) => (
                    <RecentRow
                      key={row.id}
                      row={row}
                      selected={selectedId === row.id}
                      onNavigate={onNavigate}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <div className={cn("flex gap-1 py-1", collapsed ? "flex-col" : "px-1")}>
        <Link
          href={`${ROUTES.CHAT}?history=search`}
          onClick={onNavigate}
          aria-label={collapsed ? t("searchLabel") : undefined}
          title={collapsed ? t("searchLabel") : undefined}
          className="text-muted-foreground hover:text-foreground hover:bg-foreground/5 flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs"
        >
          <Search className="size-3.5" aria-hidden />
          {!collapsed && t("searchLabel")}
        </Link>
        <Link
          href={`${ROUTES.CHAT}?history=1`}
          onClick={onNavigate}
          aria-label={collapsed ? t("allHistory") : undefined}
          title={collapsed ? t("allHistory") : undefined}
          className="text-muted-foreground hover:text-foreground hover:bg-foreground/5 flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs"
        >
          <History className="size-3.5" aria-hidden />
          {!collapsed && t("allHistory")}
        </Link>
      </div>
    </div>
  );
}

function RecentRow({
  row,
  selected,
  onNavigate,
}: {
  row: Conversation;
  selected: boolean;
  onNavigate?: () => void;
}) {
  const t = useTranslations("chat");
  const sidebar = useTranslations("chat.sidebar");
  return (
    <Link
      href={conversationHref(row.id)}
      onClick={onNavigate}
      aria-current={selected ? "page" : undefined}
      title={row.title || t("newConversation")}
      className={cn(
        "hover:bg-foreground/5 flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 text-[13px]",
        selected && "bg-accent",
      )}
    >
      <span className={cn("min-w-0 flex-1 truncate", row.unread && !selected && "font-semibold")}>
        {row.title || t("newConversation")}
      </span>
      {row.unread && !selected && (
        <span
          role="status"
          aria-label={sidebar("unread")}
          className="bg-info size-1.5 shrink-0 rounded-full"
        />
      )}
    </Link>
  );
}
