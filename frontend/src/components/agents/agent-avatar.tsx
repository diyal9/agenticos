"use client";

import { useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui";
import { AvatarFace } from "@/components/ui/avatar-face";
import { avatarPalette } from "@/lib/avatar-color";
import { agentAvatarUrl } from "@/lib/agent-avatar-url";
import { useOrgStore } from "@/stores/org-store";
import { cn } from "@/lib/utils";

const SIZES = {
  sm: "h-6 w-6 text-[11px]",
  md: "h-9 w-9 text-xs",
  lg: "h-14 w-14 text-base",
  xl: "h-20 w-20 text-lg",
} as const;

const GAME_ROLE_MARKS = new Map([
  ["product-producer-partner", "PM"],
  ["product-prd-author", "GD"],
  ["game-developer", "DEV"],
  ["game-artist", "ART"],
  ["game-qa", "QA"],
  ["game-operations", "OPS"],
]);

/** Role marks use a rounded tile, including when replaced by an uploaded image. */
export function agentAvatarShape(slug: string): "circle" | "tile" {
  return GAME_ROLE_MARKS.has(slug) ? "tile" : "circle";
}

export interface AgentAvatarProps {
  /** Which agent's uploaded picture to fetch, when it has one. */
  agentId: string;
  /**
   * The handle the generated face is drawn from.
   *
   * Not the id, which is what it used to be, and not the name. The handle is
   * derived from the name and then frozen, so the face can be shown before the
   * agent exists - the creation dialog draws it while somebody is still typing -
   * and renaming still does not hand an agent somebody else's face. Required
   * rather than optional: a fallback to the id would give one agent two faces
   * depending on which screen you were looking at.
   */
  slug: string;
  /** False skips the request entirely and renders the fallback. */
  hasAvatar?: boolean;
  /** The chosen colour slot (1..10); null or absent derives it from the id. */
  colorSlot?: number | null;
  size?: keyof typeof SIZES;
  /**
   * Bumped to defeat the browser cache after an upload. Without it a replaced
   * picture keeps rendering as the old one until a hard reload, because the URL
   * did not change.
   */
  version?: number;
  /**
   * Draws the face mid-thought while the agent is answering. Only worth setting
   * where a turn is actually in flight - it costs inline SVG per face.
   */
  thinking?: boolean;
  /** Unframed portrait treatment shared across the console. */
  unframed?: boolean;
  /** The one face a screen is built around: see `AvatarFace`'s `alive`. */
  alive?: boolean;
  className?: string;
}

/**
 * An agent's picture, everywhere an agent is named.
 *
 * The image is fetched from the API rather than from a public URL: reading it
 * goes through the same access check as reading the agent, so an avatar cannot
 * be used to confirm that an agent id exists.
 *
 * Without one, a face generated from the agent's handle - not a generic robot
 * glyph. A wall of identical robots tells the reader nothing, and telling two
 * agents apart at a glance is the whole point of having a picture. The handle
 * rather than the name, because it is frozen at creation: renaming an agent does
 * not hand it somebody else's face, and the face can be drawn before the agent
 * exists at all.
 */
export function AgentAvatar({
  agentId,
  slug,
  hasAvatar = false,
  colorSlot,
  size = "md",
  version,
  thinking,
  className,
  unframed = true,
  alive,
}: AgentAvatarProps) {
  const organizationId = useOrgStore((state) => state.activeOrgId);
  const role = GAME_ROLE_MARKS.get(slug);
  const palette = role ? avatarPalette(slug, colorSlot) : undefined;
  const src = hasAvatar ? agentAvatarUrl(agentId, organizationId, version) : null;
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <Avatar
      data-agent-avatar={agentId}
      className={cn(SIZES[size], "shrink-0", role && "rounded-md", className, unframed && "ring-0")}
    >
      {src && (
        <AvatarImage
          src={src}
          alt=""
          onLoadingStatusChange={(status) => {
            if (status === "error") setFailed(src);
          }}
        />
      )}
      {/* Keep the role mark or generated face hidden until an uploaded picture fails. */}
      {(!src || failed === src) && (
        <AvatarFallback
          className={cn(
            "bg-transparent",
            role && "rounded-md font-mono text-[10px] leading-none font-semibold tracking-tight",
            palette?.bg,
            palette?.fg,
          )}
        >
          {role ? (
            <span aria-hidden>{role}</span>
          ) : (
            <AvatarFace
              seed={slug}
              colorSlot={colorSlot}
              thinking={thinking}
              alive={alive}
              background={!unframed}
              className={unframed ? "scale-110" : undefined}
            />
          )}
        </AvatarFallback>
      )}
    </Avatar>
  );
}
