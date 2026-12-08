"use client";

import { useEffect, useRef, useState } from "react";
import { useConsoleRouter as useRouter } from "@/hooks/use-console-router";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/dashboard/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { EntityAvatar } from "@/components/ui/entity-avatar";
import { ListCard } from "@/components/ui/list-card";
import { useAuth } from "@/hooks/use-auth";
import { ROUTES } from "@/lib/constants";
import { invitationFailure, type InvitationFailure } from "@/lib/invitation-failure";
import { pendingLandingFor } from "@/lib/invitation-links";
import { qk } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { ProjectInvitationOffer } from "./project-invitation-offer";
import type { InvitationAccepted, StagedInvitationPreview } from "@/types";

type Presentation = "page" | "inline";

type Status =
  { phase: "idle" | "loading" | "joined" } | { phase: "failed"; failure: InvitationFailure };

/**
 * The confirm-and-join card both invitation paths render.
 *
 * Both accept through a staged handle (#1414): the pending landing redeems the one
 * staged before sign-in, and the token page stages its own on arrival, so a person
 * signed in as the wrong account can sign out and continue without the token riding
 * the sign-in round trip. What differs is whether the card asks first - see
 * `automatic`. The wording, the states and where a success or a refusal lands are the
 * same, so they live here once rather than in two components that drift.
 */
export function InvitationAcceptCard({
  accept,
  flow,
  invitation,
  presentation = "page",
  onAccepted,
  automatic = false,
}: {
  accept: () => Promise<InvitationAccepted | string>;
  /** The staged flow being accepted; signing out to switch accounts returns to it. */
  flow: string | null;
  /** What the invitation offers, once read: the card names the organization and role. */
  invitation?: Pick<
    StagedInvitationPreview,
    | "organization_name"
    | "organization_avatar_color"
    | "role"
    | "project_id"
    | "project_name"
    | "grant"
  >;
  presentation?: Presentation;
  /** Replaces navigation after the accepted organization becomes active. */
  onAccepted?: (organizationId: string) => void;
  /**
   * Accept an organization-only invitation on arrival after the visitor followed
   * its link and signed in or up. Project invitations require explicit confirmation
   * of the project and grant. A person already signed in is also asked first.
   */
  automatic?: boolean;
}) {
  const t = useTranslations("pages.invitations");
  const invitations = useTranslations("invitations");
  const project = useTranslations("invitations.project");
  const nav = useTranslations("nav");
  const orgs = useTranslations("pages.orgs");
  const router = useRouter();
  const queryClient = useQueryClient();
  const setActiveOrgId = useOrgStore((state) => state.setActiveOrgId);
  const [status, setStatus] = useState<Status>({ phase: automatic ? "loading" : "idle" });

  const started = useRef(false);

  const handleAccept = async () => {
    setStatus({ phase: "loading" });
    try {
      const accepted = await accept();
      const organizationId = typeof accepted === "string" ? accepted : accepted.organization_id;
      const projectId = typeof accepted === "string" ? null : accepted.project_id;
      // The person accepted an invitation to work there, so that is where the
      // console now is - not still in whichever organization it had selected
      // (#2156). The list is refetched first, so the switcher can name it.
      await queryClient.invalidateQueries({ queryKey: qk.organizations.list() });
      setActiveOrgId(organizationId);
      setStatus({ phase: "joined" });
      if (onAccepted) onAccepted(organizationId);
      else
        router.push(
          projectId ? ROUTES.PROJECT_DETAIL(projectId) : "/onboarding?welcome=1&entry=joined",
        );
    } catch (error) {
      setStatus({ phase: "failed", failure: invitationFailure(error) });
    }
  };

  useEffect(() => {
    // Once per mount: a remount in development must not accept twice.
    if (!automatic || started.current) return;
    started.current = true;
    void handleAccept();
    // handleAccept is recreated every render; the ref, not the deps, bounds this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [automatic]);

  const organization = invitation?.organization_name;
  const role = invitation
    ? invitations.has(`received.roles.${invitation.role}`)
      ? invitations(`received.roles.${invitation.role}`)
      : invitation.role
    : null;

  const awaitingConfirmation =
    !automatic && (status.phase === "idle" || status.phase === "loading");
  const acceptLabel = status.phase === "loading" ? t("joining") : t("acceptInvitation");

  if (presentation === "page" && awaitingConfirmation && organization && role) {
    return (
      <InvitationFrame presentation="page" title={t("teamInvitation")} flush>
        <DataTable
          stackOnNarrow
          className="rounded-none border-0 bg-transparent"
          rows={[{ organization, role }]}
          getRowKey={(row) => row.organization}
          columns={[
            {
              key: "organization",
              header: nav("organization"),
              className: "pl-5 @max-md/table:w-full",
              cell: (row) => (
                <div className="flex min-w-0 items-center gap-3">
                  <EntityAvatar
                    seed={row.organization}
                    name={row.organization}
                    colorSlot={invitation?.organization_avatar_color}
                    className="size-8 shrink-0 text-[11px]"
                    ariaHidden
                  />
                  <span className="font-medium [overflow-wrap:anywhere] break-words">
                    {row.organization}
                  </span>
                </div>
              ),
            },
            {
              key: "role",
              header: orgs("role2"),
              className: "@max-md/table:flex-1 @max-md/table:pl-5",
              cell: (row) => (
                <div className="space-y-1">
                  <Badge>{row.role}</Badge>
                  {invitation?.project_id && (
                    <p className="text-muted-foreground text-xs">
                      <ProjectInvitationOffer
                        projectId={invitation.project_id}
                        projectName={invitation.project_name}
                        grant={invitation.grant}
                      />
                    </p>
                  )}
                </div>
              ),
            },
            {
              key: "actions",
              header: "",
              align: "right",
              className: "w-0 pe-5 @max-md/table:w-full @max-md/table:px-5",
              cell: () => (
                <div className="flex flex-wrap gap-2 @max-md/table:w-full">
                  <Button
                    onClick={handleAccept}
                    disabled={status.phase === "loading"}
                    className="@max-md/table:flex-1"
                  >
                    {acceptLabel}
                  </Button>
                  {invitation?.project_id && (
                    <Button variant="outline" onClick={() => router.push(ROUTES.PROJECTS)}>
                      {project("notNow")}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </InvitationFrame>
    );
  }

  return (
    <InvitationFrame
      presentation={presentation}
      title={organization ? invitations("staged.title", { organization }) : t("teamInvitation")}
      description={role ? invitations("received.role", { role }) : t("youAposVeBeen")}
    >
      {invitation?.project_id && (
        <p className="text-muted-foreground text-sm">
          <ProjectInvitationOffer
            projectId={invitation.project_id}
            projectName={invitation.project_name}
            grant={invitation.grant}
          />
        </p>
      )}
      {status.phase === "joined" && (
        <>
          <CheckCircle2
            className={cn("text-foreground", presentation === "page" ? "size-6" : "size-12")}
            aria-hidden
          />
          <p className="text-sm font-medium">{t("youJoinedOrganization")}</p>
        </>
      )}
      {status.phase === "failed" && (
        <InvitationFailureNotice
          failure={status.failure}
          flow={flow}
          organization={organization}
          presentation={presentation}
          onRetry={handleAccept}
        />
      )}
      {automatic && status.phase === "loading" && (
        <div
          role="status"
          className={cn(
            "flex items-center gap-3",
            presentation === "page" ? "flex-row" : "flex-col",
          )}
        >
          <Loader2 className="text-primary h-8 w-8 animate-spin" aria-hidden />
          <p className="text-muted-foreground text-sm">
            {organization ? invitations("staged.joining", { organization }) : t("joining")}
          </p>
        </div>
      )}
      {awaitingConfirmation && (
        <>
          <p className="text-muted-foreground text-sm">{t("clickBelowAcceptInvitation")}</p>
          <Button
            onClick={handleAccept}
            disabled={status.phase === "loading"}
            className={presentation === "inline" ? "w-full" : undefined}
          >
            {acceptLabel}
          </Button>
          {invitation?.project_id && (
            <Button variant="outline" onClick={() => router.push(ROUTES.PROJECTS)}>
              {project("notNow")}
            </Button>
          )}
        </>
      )}
    </InvitationFrame>
  );
}

/** The standalone page uses the console's list layout. Onboarding embeds a card. */
export function InvitationFrame({
  presentation,
  title,
  description,
  flush = false,
  children,
}: {
  presentation: Presentation;
  title: string;
  description?: string;
  flush?: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("pages.invitations");
  if (presentation === "page") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 sm:px-6 sm:py-7">
        <PageHeader title={title} description={description} descriptionMode="summary" />
        <ListCard
          namedByPage
          title={title}
          role="region"
          aria-label={t("teamInvitation")}
          className={flush ? "overflow-hidden" : undefined}
          contentClassName={flush ? "p-0" : "flex flex-col items-start gap-4 py-4 sm:py-5"}
        >
          {children}
        </ListCard>
      </div>
    );
  }
  return (
    <Card className="w-full" role="region" aria-label={t("teamInvitation")}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex flex-col items-center gap-4 text-center">{children}</CardContent>
    </Card>
  );
}

/**
 * Why the invitation was not accepted, and the one way forward that fits.
 *
 * A retry is offered only where the same request can succeed later - no free seat,
 * a server that did not answer, a failure nothing explained. A dead invitation asks
 * for a new link instead: retrying it used to be the only button, and it could never
 * work (#3730).
 */
export function InvitationFailureNotice({
  failure,
  flow,
  organization,
  presentation,
  onRetry,
}: {
  failure: InvitationFailure;
  flow: string | null;
  organization?: string;
  presentation: Presentation;
  onRetry?: () => void;
}) {
  const t = useTranslations("invitations.failure");
  const page = useTranslations("pages.invitations");
  const start = useTranslations("start");
  const router = useRouter();
  const { logout } = useAuth();
  const signedInAs = useAuthStore((state) => state.user?.email ?? "");
  const setActiveOrgId = useOrgStore((state) => state.setActiveOrgId);

  let heading: string;
  let body: string;
  let action: React.ReactNode = null;
  let retry = false;
  switch (failure.kind) {
    case "wrongAccount":
      heading = t("wrongAccountTitle");
      body = failure.invitedEmail
        ? t("wrongAccountEmail", { invited: failure.invitedEmail, current: signedInAs })
        : t("wrongAccountDomain", { domain: failure.emailDomain ?? "", current: signedInAs });
      action = (
        <Button onClick={() => void logout(flow ? pendingLandingFor(flow) : undefined)}>
          {t("signOutAndContinue")}
        </Button>
      );
      break;
    case "alreadyMember": {
      const name = failure.organizationName ?? organization;
      heading = name ? t("alreadyMemberTitle", { organization: name }) : t("alreadyMemberUnnamed");
      body = t("alreadyMemberBody");
      action = (
        <Button
          onClick={() => {
            if (failure.organizationId) setActiveOrgId(failure.organizationId);
            router.push(ROUTES.CHAT);
          }}
        >
          {name ? t("open", { organization: name }) : t("openUnnamed")}
        </Button>
      );
      break;
    }
    case "expired":
    case "revoked":
    case "used":
      heading = t(`${failure.kind}Title`);
      body = t("askForNewLink");
      break;
    case "refused":
      heading = t("refusedTitle");
      body = t("refusedBody");
      break;
    case "lapsed":
      heading = t("lapsedTitle");
      body = t("lapsedBody");
      break;
    case "seatLimit":
      heading = t("seatLimitTitle");
      body = t("seatLimitBody");
      retry = true;
      break;
    case "unavailable":
      heading = t("unavailableTitle");
      body = t("unavailableBody");
      retry = true;
      break;
    case "failed":
      heading = page("failedAcceptInvitation");
      body = t("failedBody");
      retry = true;
      break;
  }
  const offerStart =
    presentation === "page" && failure.kind !== "alreadyMember" && failure.kind !== "wrongAccount";

  return (
    <>
      <XCircle
        className={cn("text-destructive", presentation === "page" ? "size-6" : "size-12")}
        aria-hidden
      />
      <div role="alert" className="space-y-1">
        <p className="text-sm font-medium">{heading}</p>
        <p className="text-muted-foreground text-xs">{body}</p>
      </div>
      {(action || (retry && onRetry) || offerStart) && (
        <div className={cn("flex flex-wrap gap-2", presentation === "inline" && "justify-center")}>
          {action}
          {retry && onRetry && (
            <Button variant="outline" onClick={onRetry}>
              {start("retry")}
            </Button>
          )}
          {offerStart && (
            <Button variant="outline" onClick={() => router.push("/onboarding")}>
              {start("openStart")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
