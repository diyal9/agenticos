"use client";

/** Shared desktop and phone navigation chrome. The account menu owns organization
 * switching; recent projects and chats share the scrollable destinations. */

import Link from "next/link";
import { useConversationStore } from "@/stores";
import { chatNavigationKey } from "@/stores/conversation-store";
import { usePathname, useSearchParams } from "next/navigation";
import { SquarePen } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";

import { SidebarDesktopOffer, SidebarPromotions } from "./sidebar-promotions";
import { useSidebarPromotions } from "@/hooks/use-sidebar-promotions";
import { ConsoleVersion } from "@/components/layout/console-version";

import { NotificationBell } from "@/components/layout/notification-bell";
import { SidebarUser } from "@/components/layout/sidebar-user";
import { SIDEBAR_NAV_LINK } from "@/components/ui/control-styles";
import { SCROLL_FADE_Y, useScrollFade } from "@/components/ui/scroll-fade";
import { cn } from "@/lib/utils";
import { ConsoleNavigationDialog } from "@/components/settings/console-navigation-dialog";

export function SidebarShell({
  children,
  collapsed = false,
  onNavigate,
  drawer = false,
}: {
  children: ReactNode;
  collapsed?: boolean;
  onNavigate?: () => void;
  /** The phone slide-over, whose top bar already carries the bell. */
  drawer?: boolean;
}) {
  const t = useTranslations("workspaceHome");
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const previousLocation = useRef(`${pathname}?${search}`);
  useEffect(() => {
    const location = `${pathname}?${search}`;
    if (previousLocation.current === location) return;
    previousLocation.current = location;
    if (!pathname.endsWith("/chat") || chatNavigationKey(new URLSearchParams(search)) === null) {
      const navigation = useConversationStore.getState();
      navigation.finishChatNavigation(navigation.chatNavigationRequest);
    }
  }, [pathname, search]);
  // Groups opened past the column's height scroll under the footer; the fade
  // says so instead of half an icon peeking out above it.
  const destinations = useRef<HTMLDivElement>(null);
  useScrollFade(destinations, "y");
  // Read once here for the setup card and the desktop icon: two readers would
  // be two requests for one decision.
  const promotions = useSidebarPromotions();
  return (
    <>
      <div className={cn("flex shrink-0 pt-1 pb-2", collapsed ? "justify-center px-1" : "px-3")}>
        <Link
          href="/chat?new=workspace"
          onNavigate={() =>
            useConversationStore.getState().beginChatNavigation("/chat?new=workspace")
          }
          onClick={onNavigate}
          aria-label={collapsed ? t("newChat") : undefined}
          title={collapsed ? t("newChat") : undefined}
          className={cn(
            SIDEBAR_NAV_LINK,
            collapsed ? "w-9 justify-center p-0" : "w-full justify-start gap-3 px-2.5",
          )}
          data-tour="chat-start"
        >
          <SquarePen className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
          {!collapsed && t("newChat")}
        </Link>
      </div>
      <div
        ref={destinations}
        className={cn(
          "flex min-h-0 flex-1 scrollbar-thin flex-col overflow-y-auto overscroll-contain",
          !collapsed && "[scrollbar-gutter:stable]",
          SCROLL_FADE_Y,
        )}
      >
        {children}
      </div>

      <SidebarPromotions promotions={promotions} collapsed={collapsed} onNavigate={onNavigate} />
      <div
        className={cn(
          "flex shrink-0 flex-col gap-1 py-2",
          collapsed ? "items-center px-1" : "px-3",
        )}
      >
        {/* The language and the theme used to be
            here too, which filed "set this once" beside "find something" under
            four unlabelled glyphs; they are named rows in the account menu
            below now. */}
        <div className={cn("flex items-center gap-0.5", collapsed && "flex-col")}>
          {!drawer && <NotificationBell variant="icon" />}
          <ConsoleNavigationDialog compact sidebar />
          <SidebarDesktopOffer promotions={promotions} />
          <ConsoleVersion collapsed={collapsed} />
        </div>
        <SidebarUser compact={collapsed} />
      </div>
    </>
  );
}
