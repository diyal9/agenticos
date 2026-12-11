"use client";

import { ProjectAvatar } from "@/components/projects/project-avatar";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { MessageCircle } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";

import { useProjectOfConversation, useProjects } from "@/hooks/use-projects";
import { usePermissions } from "@/hooks/use-permissions";
import { stripLocale } from "@/lib/active-route";
import { ROUTES } from "@/lib/constants";
import { SIDEBAR_NAV_LINK } from "@/components/ui/control-styles";
import { cn } from "@/lib/utils";
import { Perm } from "@/types/permissions";
import type { Project } from "@/types/projects";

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
        "text-foreground/75 h-10 min-w-0 text-sm",
        collapsed ? "touch:min-w-10 w-9 justify-center" : "w-full gap-3 px-2.5",
      )}
    >
      <span className="relative shrink-0">
        <ProjectAvatar name={project.name} className="size-5" />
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

  return link;
}
