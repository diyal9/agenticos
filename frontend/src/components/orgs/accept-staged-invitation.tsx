"use client";

import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { InvitationAcceptCard, InvitationFrame } from "@/components/orgs/invitation-accept-card";
import { Button } from "@/components/ui/button";
import { INVITATION_FLOW_PARAM, pendingLandingFor } from "@/lib/invitation-links";
import { acceptStagedInvitation } from "@/lib/invitation-staging";
import { useStagedInvitationQuery } from "@/hooks/use-staged-invitation";

/**
 * Closing a staged invitation once the invitee has signed in (#1414).
 *
 * An invitee who followed the deep link signed out had the token exchanged for an
 * httpOnly-cookie handle before login and was sent here afterwards; there is no
 * token in the URL to hold, only the `flow` naming which staging's cookie to redeem,
 * so the accept redeems that cookie server-side. The page is inside the dashboard,
 * so `AuthGuard` has already ensured a session - a handle that expired, or a page
 * opened without a flow or its cookie, is reported as a refused invitation by the
 * accept call, the same as any other.
 *
 * Organization-only invitations still accept on arrival. Project invitations wait
 * for a readable preview, then require a deliberate confirmation of their target
 * and access level before the staged handle is redeemed.
 */
export function AcceptStagedInvitation({
  presentation = "page",
  onAccepted,
}: {
  presentation?: "page" | "inline";
  onAccepted?: (organizationId: string) => void;
} = {}) {
  const t = useTranslations("invitations.project");
  const page = useTranslations("pages.invitations");
  const flow = useSearchParams().get(INVITATION_FLOW_PARAM);
  const preview = useStagedInvitationQuery(flow ? pendingLandingFor(flow) : null);
  if (flow && (preview.isPending || !preview.data)) {
    return (
      <InvitationFrame presentation={presentation} title={page("teamInvitation")}>
        {preview.isPending ? (
          <div role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("previewLoading")}
          </div>
        ) : (
          <>
            <p role="alert" className="text-muted-foreground text-sm">
              {t("previewFailed")}
            </p>
            <Button variant="outline" onClick={() => void preview.refetch()}>
              {t("tryAgain")}
            </Button>
          </>
        )}
      </InvitationFrame>
    );
  }
  return (
    <InvitationAcceptCard
      presentation={presentation}
      onAccepted={onAccepted}
      automatic={!preview.data?.project_id}
      flow={flow}
      invitation={preview.data ?? undefined}
      accept={() => acceptStagedInvitation(flow)}
    />
  );
}
