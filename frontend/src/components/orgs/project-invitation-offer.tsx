"use client";

import { useTranslations } from "next-intl";

type ProjectGrant = "read" | "use" | "edit";

/** The project target the server will recheck when the invitation is accepted. */
export function ProjectInvitationOffer({
  projectId,
  projectName,
  grant,
}: {
  projectId?: string | null;
  projectName?: string | null;
  grant?: ProjectGrant | null;
}) {
  const t = useTranslations("invitations.project");
  if (!projectId) return null;
  const level = grant ? t(grant) : t("unknownGrant");
  return (
    <span>
      {projectName ? t("named", { name: projectName, level }) : t("unavailable", { level })}
    </span>
  );
}
