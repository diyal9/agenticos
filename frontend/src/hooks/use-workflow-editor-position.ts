"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { scopePathTo } from "@/components/workflows/canvas/scope-view";
import { useAuthStore } from "@/stores/auth-store";
import { useOrgStore } from "@/stores/org-store";
import { useWorkflowEditorStore } from "@/stores/workflow-editor-store";
import type { WorkflowGraph } from "@/lib/workflows/types";

export type EditorTab = "config" | "io" | "debug" | "settings";
interface Position {
  nodeId: string | null;
  tab: EditorTab;
  expanded: boolean;
}
const PREFIX = "agenticos:editor-position:v1:";
const tabs: readonly string[] = ["config", "io", "debug", "settings"];

export function readEditorPosition(key: string): Position | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value !== "object" || value === null) return null;
    const data = value as Record<string, unknown>;
    if (
      (data.nodeId === null || typeof data.nodeId === "string") &&
      typeof data.tab === "string" &&
      tabs.includes(data.tab) &&
      typeof data.expanded === "boolean"
    )
      return { nodeId: data.nodeId, tab: data.tab as EditorTab, expanded: data.expanded };
  } catch {
    /* Browser storage may be unavailable or contain an old invalid record. */
  }
  return null;
}

function writePosition(key: string, value: Position) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Position is optional; it must not prevent editing. */
  }
}

let observing = false;
function observeAuthentication() {
  if (observing) return;
  observing = true;
  useAuthStore.subscribe((next, previous) => {
    const owner = previous.sessionOwnerId ?? previous.user?.id;
    if (
      !owner ||
      (next.sessionGeneration === previous.sessionGeneration &&
        (next.sessionOwnerId ?? next.user?.id) === owner)
    )
      return;
    try {
      const prefix = PREFIX + encodeURIComponent(owner) + ":";
      for (let index = sessionStorage.length - 1; index >= 0; index--) {
        const key = sessionStorage.key(index);
        if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
      }
    } catch {
      /* Storage loss also prevents restoration. */
    }
  });
}

/** Only view coordinates are remembered. Runs and their authorization use the existing debug session. */
export function useWorkflowEditorPosition(
  graph: WorkflowGraph | null,
  readOnly: boolean,
  canDebug = true,
) {
  const user = useAuthStore((state) =>
    state.isAuthenticated ? (state.sessionOwnerId ?? state.user?.id) : null,
  );
  const generation = useAuthStore((state) => state.sessionGeneration);
  const org = useOrgStore((state) => state.activeOrgId);
  const workflow = useWorkflowEditorStore((state) => state.workflowId);
  const selection = useWorkflowEditorStore((state) => state.selection);
  const expandedNode = useWorkflowEditorStore((state) => state.editingNodeId);
  const key =
    user && org && workflow && !readOnly
      ? PREFIX + [user, org, workflow].map(encodeURIComponent).join(":")
      : null;
  const scope = JSON.stringify([key, generation]);
  const restored = useRef<string | null>(null);
  const [view, setView] = useState<{ scope: string; nodeId: string | null; tab: EditorTab }>({
    scope: "",
    nodeId: null,
    tab: "config",
  });
  const staleSelection =
    view.scope === scope &&
    view.nodeId !== null &&
    graph !== null &&
    (!graph.nodes.some((node) => node.id === view.nodeId) ||
      (expandedNode !== view.nodeId &&
        (selection.nodeIds.length !== 1 ||
          selection.nodeIds[0] !== view.nodeId ||
          selection.edgeIds.length > 0)));
  if (staleSelection) setView({ scope, nodeId: null, tab: "config" });
  const nodeId = view.scope === scope && !staleSelection ? view.nodeId : null;
  const tab = view.scope === scope ? view.tab : "config";
  useEffect(observeAuthentication, []);
  useEffect(() => {
    if (!graph || readOnly || restored.current === scope) return;
    restored.current = scope;
    const previous = key ? readEditorPosition(key) : null;
    const node = previous?.nodeId
      ? graph.nodes.find((item) => item.id === previous.nodeId)
      : undefined;
    const valid = node ?? null;
    setView({
      scope,
      nodeId: valid?.id ?? null,
      tab: valid && (previous!.tab !== "debug" || canDebug) ? previous!.tab : "config",
    });
    const store = useWorkflowEditorStore.getState();
    useWorkflowEditorStore.setState({ scopePath: valid ? scopePathTo(graph, valid.id) : [] });
    store.setSelection({ nodeIds: valid ? [valid.id] : [], edgeIds: [] });
    store.editNode(valid && previous?.expanded ? valid.id : null);
    if (key && previous && !valid)
      writePosition(key, { nodeId: null, tab: "config", expanded: false });
  }, [scope, graph, key, canDebug, readOnly]);
  useEffect(() => {
    if (!key || !graph || restored.current !== scope || view.scope !== scope) return;
    const selected = nodeId ?? expandedNode;
    const valid =
      selected &&
      graph.nodes.some((node) => node.id === selected) &&
      (expandedNode === selected ||
        (selection.nodeIds.length === 1 &&
          selection.nodeIds[0] === selected &&
          selection.edgeIds.length === 0));
    if (selected && !valid) {
      useWorkflowEditorStore.getState().editNode(null);
    }
    writePosition(key, {
      nodeId: valid ? selected : null,
      tab,
      expanded: Boolean(valid && expandedNode === selected),
    });
  }, [key, graph, scope, view.scope, nodeId, expandedNode, tab, selection]);
  const setNodeId = useCallback(
    (next: string | null) =>
      setView((current) => ({
        scope,
        nodeId: next,
        tab: current.scope === scope && current.nodeId === next ? current.tab : "config",
      })),
    [scope],
  );
  const setTab = useCallback((next: string) => {
    if (tabs.includes(next)) setView((current) => ({ ...current, tab: next as EditorTab }));
  }, []);
  return { quickId: nodeId, setQuickId: setNodeId, tab, setTab };
}
