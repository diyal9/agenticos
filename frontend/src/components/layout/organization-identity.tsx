"use client";

import { Building2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { EntityAvatar } from "@/components/ui/entity-avatar";
import { useOrganizations } from "@/hooks";
import { cn } from "@/lib/utils";

/** Read-only tenant identity; switching organizations lives in the account menu. */
export function OrganizationIdentity({ collapsed = false }: { collapsed?: boolean }) {
  const t = useTranslations("teams");
  const { activeOrg } = useOrganizations();
  const name = activeOrg?.name ?? t("organizationLabel");

  return (
    <div
      data-tour="organization-switcher"
      role="status"
      aria-label={name}
      title={collapsed ? name : undefined}
      className={cn(
        "flex min-h-10 items-center rounded-xl",
        collapsed ? "size-10 justify-center" : "w-full gap-2.5 px-2.5",
      )}
    >
      {activeOrg ? (
        <EntityAvatar
          seed={activeOrg.id}
          name={activeOrg.name}
          imageSrc={`/api/orgs/${activeOrg.id}/avatar?v=${activeOrg.updated_at ?? ""}`}
          hasImage={!!activeOrg.avatar_url}
          colorSlot={activeOrg.avatar_color}
          size="sm"
          className="shrink-0"
          ariaHidden
        />
      ) : (
        <Building2 className="text-muted-foreground size-7 shrink-0 p-1" aria-hidden />
      )}
      {!collapsed && <span className="min-w-0 truncate text-sm font-medium">{name}</span>}
    </div>
  );
}
