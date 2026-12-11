"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface EmbeddedDraft {
  read: () => string;
  write: (text: string) => void;
}

/** Optional host controls for a persisted conversation inside another workspace. */
export const EmbeddedChatContext = createContext<{
  draft: EmbeddedDraft;
  canWrite: boolean;
  milestoneKey?: string;
  composerCopy?: { placeholder: string; sendLabel: string };
  messageActions: (messageId: string) => ReactNode;
} | null>(null);

export function useEmbeddedChat() {
  return useContext(EmbeddedChatContext);
}
