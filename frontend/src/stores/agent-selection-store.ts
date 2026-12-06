"use client";

import { create, createStore, type StateCreator } from "zustand";
import { persist } from "zustand/middleware";

import { scopedStore } from "./chat-scope-context";

/**
 * Which published agent the chat is addressed to.
 *
 * `selectedAgentId` is the live choice. `null` means no agent has been chosen
 * yet - a fresh browser, or a selection pointing at an agent that has since
 * been unpublished. The chat offers only published agents, so the picker
 * resolves `null` to the default agent (or the first published one) as soon as
 * the list arrives rather than leaving the composer unaddressed.
 *
 * `defaultAgentId` is the user's standing preference: the agent a new chat
 * starts with. It is a fallback, not a lock - switching agents mid-thread
 * leaves it alone, and it only takes effect when a conversation begins or the
 * live selection is empty or stale.
 *
 * `selectedWorkflowId` addresses the chat to a published workflow instead: each
 * next message then starts one run, and its answer comes back into the thread.
 * Sending or picking an agent clears the one-time choice.
 *
 * Persisted to localStorage the same way the knowledge-base draft is, so the
 * agent choice survives a refresh or a new tab. A scoped conversation - the
 * Architect's window, the Builder's test panel - keeps its own in memory: it
 * shares this origin's storage with the console, and writing there would switch
 * the main chat to the agent the window is fixed on. Only ids are kept: the name is
 * server state and is resolved where it is rendered, so a renamed agent does
 * not keep answering under its old label.
 */
export interface AgentSelectionState {
  selectedAgentId: string | null;
  defaultAgentId: string | null;
  selectedWorkflowId: string | null;
  select: (agentId: string | null) => void;
  setDefault: (agentId: string | null) => void;
  selectWorkflow: (workflowId: string | null) => void;
}

const agentSelectionState: StateCreator<AgentSelectionState> = (set) => ({
  selectedAgentId: null,
  defaultAgentId: null,
  selectedWorkflowId: null,
  select: (agentId) => set({ selectedAgentId: agentId, selectedWorkflowId: null }),
  setDefault: (agentId) => set({ defaultAgentId: agentId }),
  selectWorkflow: (workflowId) => set({ selectedWorkflowId: workflowId }),
});

/** A copy of its own, held in memory and addressed to `agentId`, for a conversation in a scope - see `ChatScope`. */
export const createAgentSelectionStore = (agentId: string | null) =>
  createStore<AgentSelectionState>()((...args) => ({
    ...agentSelectionState(...args),
    selectedAgentId: agentId,
  }));

export const useAgentSelectionStore = scopedStore(
  create<AgentSelectionState>()(
    persist(agentSelectionState, {
      name: "agent-selection",
      version: 1,
      partialize: ({ selectedAgentId, defaultAgentId }) => ({ selectedAgentId, defaultAgentId }),
      merge: (saved, current) => ({
        ...current,
        ...(saved as Partial<Pick<AgentSelectionState, "selectedAgentId" | "defaultAgentId">>),
        selectedWorkflowId: null,
      }),
    }),
  ),
  (scope) => scope.agentSelection,
);
