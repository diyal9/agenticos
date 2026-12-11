import { ChevronRight, Flame, FolderOpen, WandSparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import {
  SIDEBAR_CHEVRON,
  SIDEBAR_DISCLOSURE,
  SIDEBAR_NAV_LINK,
} from "@/components/ui/control-styles";
import { cn } from "@/lib/utils";

const workshopItems = [
  {
    label: "creativeWorkshop",
    icon: WandSparkles,
    href: "https://create.forevernine.net/workshop",
  },
  { label: "workshopProjects", icon: FolderOpen, href: "https://create.forevernine.net/projects" },
] as const;

export function WorkshopMenu({
  onNavigate,
  collapsed,
}: {
  onNavigate?: () => void;
  collapsed: boolean;
}) {
  const t = useTranslations("nav");
  const label = t("workshop");
  const [open, setOpen] = useState(false);
  const submenuId = useId();
  const row = collapsed ? "touch:min-w-10 w-9 justify-center" : "w-full gap-3 px-2.5";

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={submenuId}
        aria-label={collapsed ? label : undefined}
        title={collapsed ? label : undefined}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          collapsed ? cn(SIDEBAR_NAV_LINK, row) : cn(SIDEBAR_DISCLOSURE, "pe-8"),
          "text-start",
        )}
      >
        <Flame className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
        {!collapsed && (
          <>
            <span className="truncate">{label}</span>
            <ChevronRight className={cn(SIDEBAR_CHEVRON, open && "rotate-90")} aria-hidden />
          </>
        )}
      </button>
      <div id={submenuId} hidden={!open} className={cn("space-y-0.5", !collapsed && "ms-3")}>
        {workshopItems.map(({ label: key, icon: Icon, href }) => (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onNavigate}
            title={collapsed ? t(key) : undefined}
            aria-label={collapsed ? t(key) : undefined}
            className={cn(SIDEBAR_NAV_LINK, row, "text-foreground/75 h-10 text-sm")}
          >
            <Icon className="size-5 shrink-0" strokeWidth={1.75} aria-hidden />
            {!collapsed && <span className="truncate">{t(key)}</span>}
          </a>
        ))}
      </div>
    </div>
  );
}
