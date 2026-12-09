"use client";

import { ProjectAvatar } from "@/components/projects/project-avatar";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ChevronRight, MessageCircle } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useId } from "react";

import { useProjectOfConversation, useProjects } from "@/hooks/use-projects";
import { usePermissions } from "@/hooks/use-permissions";
import { stripLocale } from "@/lib/active-route";
import { ROUTES } from "@/lib/constants";
import { SIDEBAR_ICON_ACTION, SIDEBAR_NAV_LINK } from "@/components/ui/control-styles";
import { cn } from "@/lib/utils";
import { Perm } from "@/types/permissions";
import { useSidebarStore } from "@/stores";
import type { Project } from "@/types/projects";
import { ProjectConversationLinks } from "./project-conversation-links";

/** How many projects the column lists before "All projects" takes over. */
const SHOWN = 3;

/**
 * The reader's most recent projects, one row each, above "All projects".
 *
 * Each is a tile with its initial and its name - the tile alone on the rail,
 * where the row keeps its height so the column and the rail line up.
 */
export function ProjectRows({
  onNavigate,
  collapsed,
}: {
  onNavigate?: () => void;
  collapsed: boolean;
}) {
  const { can } = usePermissions();
  const pathname = stripLocale(usePathname());
  const conversationId = useSearchParams().get("id");
  const { data: conversationProjectId } = useProjectOfConversation(
    pathname === ROUTES.CHAT ? conversationId : null,
  );
  const { projects } = useProjects({ limit: SHOWN, enabled: can(Perm.projectsView) });

  return projects
    .slice(0, SHOWN)
    .map((project) => (
      <ProjectRow
        key={project.id}
        project={project}
        pathname={pathname}
        conversationProjectId={conversationProjectId ?? null}
        collapsed={collapsed}
        onNavigate={onNavigate}
      />
    ));
}

function ProjectRow({
  project,
  pathname,
  conversationProjectId,
  collapsed,
  onNavigate,
}: {
  project: Project;
  pathname: string;
  conversationProjectId: string | null;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const t = useTranslations("chat.sidebar");
  const listId = useId();
  const groupKey = `project-chats:${project.id}`;
  const open = useSidebarStore((state) => state.openGroups.includes(groupKey));
  const toggleGroup = useSidebarStore((state) => state.toggleGroup);
  const href = ROUTES.PROJECT_DETAIL(project.id);
  const active =
    pathname === href || pathname.startsWith(`${href}/`) || conversationProjectId === project.id;
  const link = (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      title={project.name}
      aria-label={
        collapsed
          ? `${project.name}${project.has_unread_chats ? ` · ${t("unread")}` : ""}`
          : undefined
      }
      className={cn(
        SIDEBAR_NAV_LINK,
        "min-w-0",
        collapsed ? "touch:min-w-10 w-9 justify-center" : "w-full gap-2.5 px-2.5 pe-10",
      )}
    >
      <span className="relative shrink-0">
        <ProjectAvatar name={project.name} />
        {collapsed && project.has_unread_chats && (
          <span
            role="img"
            aria-label={t("unread")}
            className="bg-info absolute -top-0.5 -right-1 size-1.5 rounded-full"
          />
        )}
      </span>
      {!collapsed && <span className="min-w-0 flex-1 truncate">{project.name}</span>}
      {!collapsed && project.has_unread_chats && (
        <MessageCircle
          role="img"
          aria-label={t("unread")}
          className="text-info size-3.5 shrink-0"
        />
      )}
    </Link>
  );

  if (collapsed) return link;

  const foldLabel = t(open ? "collapseHistory" : "expandHistory");

  return (
    <div className="min-w-0" role="group" aria-label={project.name}>
      <div className="relative">
        {link}
        <button
          type="button"
          title={foldLabel}
          aria-label={`${foldLabel} · ${project.name}`}
          aria-expanded={open}
          aria-controls={listId}
          className={cn(
            SIDEBAR_ICON_ACTION,
            "absolute end-1 top-1/2 -translate-y-1/2",
            !open && "rtl:rotate-180",
          )}
          onClick={() => toggleGroup(groupKey)}
        >
          <ChevronRight className={cn(open && "rotate-90")} aria-hidden />
        </button>
      </div>
      <div id={listId} hidden={!open}>
        {open && <ProjectConversationLinks projectId={project.id} onNavigate={onNavigate} />}
      </div>
    </div>
  );
}
