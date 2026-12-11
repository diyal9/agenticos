"use client";

import { useId } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Boxes, ChevronRight, Ellipsis, LibraryBig, Plug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useConsolePresentation } from "@/components/settings/console-experience-provider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SIDEBAR_NAV_LINK } from "@/components/ui/control-styles";
import { usePermissions } from "@/hooks/use-permissions";
import { usePhoneLayout } from "@/hooks/use-phone-layout";
import { NAV_GROUPS, isActive, type NavGroup, type NavItem } from "@/lib/nav-sections";
import { stripLocale } from "@/lib/active-route";
import { isMoreNavigationGroup } from "@/lib/sidebar-navigation";
import { cn } from "@/lib/utils";
import { useSidebarStore } from "@/stores/sidebar-store";
import type { Permission } from "@/types/permissions";

/** Preserve organization presentation, personal hidden entries and existing permission gates. */
function moreNavigation(
  navigation: readonly string[] | null,
  hidden: readonly string[],
  can: (permission: Permission) => boolean,
): NavGroup[] {
  const offered = navigation === null ? null : new Set([...navigation, ...hidden]);
  const hiddenNames = new Set(hidden);
  return NAV_GROUPS.filter((group) => !group.adminOnly && !group.switcherOnly)
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (isMoreNavigationGroup(group)
            ? offered === null || offered.has(item.labelKey)
            : hiddenNames.has(item.labelKey)) &&
          (!item.permission || can(item.permission)),
      ),
    }))
    .filter((group) => group.items.length > 0);
}
const GROUP_ICONS = {
  build: Boxes,
  knowledge: LibraryBig,
  monitoring: Activity,
  connections: Plug,
};

/** One responsive panel with inline groups, rather than nested hover menus. */
export function SidebarMore({
  onNavigate,
  collapsed = false,
  drawer = false,
}: {
  onNavigate?: () => void;
  collapsed?: boolean;
  drawer?: boolean;
}) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const id = useId();
  const phone = usePhoneLayout();
  const { can } = usePermissions();
  const { navigation, hiddenNavigation = [] } = useConsolePresentation();
  const groups = moreNavigation(navigation, hiddenNavigation, can);
  const current = (item: NavItem) =>
    item.exact ? stripLocale(pathname) === item.href : isActive(pathname, item.href);
  const activeGroup = groups.find((group) => group.items.some(current));
  const isMoreOpen = useSidebarStore((state) => state.isMoreOpen);
  const moreGroup = useSidebarStore((state) => state.moreGroup);
  const isDrawerOpen = useSidebarStore((state) => state.isOpen);
  const setMoreOpen = useSidebarStore((state) => state.setMoreOpen);
  // Desktop stays mounted on phones; only the currently visible surface may portal.
  const visible = drawer ? phone && isDrawerOpen : !phone && !isDrawerOpen;
  if (groups.length === 0) return null;
  const label = t("more");
  const navigate = () => {
    setMoreOpen(false);
    onNavigate?.();
  };
  return (
    <Popover
      open={isMoreOpen && visible}
      onOpenChange={(open) => setMoreOpen(open, open ? activeGroup?.labelKey : null)}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          data-tour="nav-more"
          title={collapsed ? label : undefined}
          aria-label={collapsed ? label : undefined}
          aria-current={activeGroup ? "true" : undefined}
          data-active={activeGroup ? "true" : undefined}
          className={cn(
            SIDEBAR_NAV_LINK,
            "data-[active=true]:bg-foreground/[0.08] data-[active=true]:text-foreground",
            collapsed ? "touch:min-w-10 w-9 justify-center" : "gap-3 px-2.5 text-left",
          )}
        >
          <Ellipsis className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
          {collapsed ? null : <span className="truncate">{label}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={collapsed ? "right" : "top"}
        align="start"
        collisionPadding={12}
        aria-label={label}
        className="w-72 p-1.5"
      >
        {groups.map((group) => {
          const key = group.labelKey;
          const expanded = moreGroup === key;
          const active = group === activeGroup;
          const Icon =
            key && key in GROUP_ICONS ? GROUP_ICONS[key as keyof typeof GROUP_ICONS] : null;
          return (
            <div key={key ?? "main"}>
              {key && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`${id}-${key}`}
                  data-active={active ? "true" : undefined}
                  onClick={() => setMoreOpen(true, expanded ? null : key)}
                  className={cn(
                    SIDEBAR_NAV_LINK,
                    "data-[active=true]:bg-foreground/[0.06] data-[active=true]:text-foreground w-full gap-3 px-2.5 text-start",
                  )}
                >
                  {Icon && <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />}
                  <span className="min-w-0 flex-1 truncate">{t(key)}</span>
                  <ChevronRight
                    className={cn(
                      "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
                      expanded && "rotate-90",
                    )}
                    aria-hidden
                  />
                </button>
              )}
              <div
                id={key ? `${id}-${key}` : undefined}
                hidden={!!key && !expanded}
                className={key ? "border-foreground/[0.08] ms-3 border-s ps-1.5" : undefined}
              >
                {group.items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={navigate}
                    data-tour={item.dataTour}
                    aria-current={current(item) ? "page" : undefined}
                    className={cn(SIDEBAR_NAV_LINK, "w-full gap-2.5 px-2.5 text-sm")}
                  >
                    <item.icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
