"use client";

import { useState } from "react";
import { UserPlus } from "lucide-react";
import { useTranslations } from "next-intl";

import { InviteMemberDialog } from "@/components/teams/invite-member-dialog";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";
import { useOrganizations } from "@/hooks";
import { usePermissions } from "@/hooks/use-permissions";
import { Perm } from "@/types/permissions";
import type { Project } from "@/types/projects";

/** An existing colleague uses Share; an outside address needs an org invite. */
export function ProjectInviteButton({ project }: { project: Project }) {
  const t = useTranslations("projects.invite");
  const { activeOrg } = useOrganizations();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  if (!project.can_edit || !activeOrg) return null;

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UserPlus className="size-4" aria-hidden />
        {t("action")}
      </Button>
      {can(Perm.membersManage) && can(Perm.rolesManage) ? (
        <InviteMemberDialog
          open={open}
          onOpenChange={setOpen}
          orgId={activeOrg.id}
          project={{ id: project.id, name: project.name }}
        />
      ) : (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("needsAdminTitle")}</DialogTitle>
              <DialogDescription>{t("needsAdmin", { name: project.name })}</DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
