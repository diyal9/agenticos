import type { FitViewOptions, Viewport } from "@xyflow/react";

/** Frame the whole graph, but no smaller than a node's text stays legible at. */
const FIT_VIEW = { padding: 0.2, minZoom: 0.55, maxZoom: 1 };
/** A read-only graph is looked at whole - a run, a past version - so it may shrink further. */
const FIT_VIEW_READ_ONLY = { padding: 0.15, minZoom: 0.5, maxZoom: 1 };
/**
 * A phone holds a few hundred pixels: at the legibility floor a flow of three steps
 * already runs off both edges, so the first look shows all of it and pinching reads it.
 */
// The graph determines its overview scale; a fixed floor clips longer flows.
const OVERVIEW_MIN_ZOOM = 0;
/** How far the builder may zoom out by hand. */
const MIN_ZOOM = 0.3;

/** Small workflows open as an overview and leave the minimap folded. */
export function isShortFlow(count: number): boolean {
  return count > 0 && count <= 6;
}

export function fitViewOptions(
  readOnly: boolean,
  overview: boolean,
  readableShortFlow = false,
): FitViewOptions {
  const base = readOnly ? FIT_VIEW_READ_ONLY : FIT_VIEW;
  // Short desktop flows use the available width instead of spending it on empty margins.
  if (!readOnly && readableShortFlow) return { ...base, padding: 0.04, minZoom: OVERVIEW_MIN_ZOOM };
  return overview ? { ...base, minZoom: OVERVIEW_MIN_ZOOM } : base;
}

/** The furthest out the canvas lets anyone zoom - never past what its own framing used. */
export function minZoomFor(overview: boolean): number {
  return overview ? OVERVIEW_MIN_ZOOM : MIN_ZOOM;
}

/** A manually chosen view belongs to this browser tab, workflow and loop scope. */
export function savedViewport(key: string): Viewport | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const view = JSON.parse(raw);
    return view && [view.x, view.y, view.zoom].every(Number.isFinite) && view.zoom > 0
      ? { x: view.x, y: view.y, zoom: view.zoom }
      : null;
  } catch {
    // Unavailable storage or an unreadable entry leaves the normal initial fit in charge.
    return null;
  }
}

export function rememberViewport(key: string, view: Viewport | null) {
  try {
    if (view) sessionStorage.setItem(key, JSON.stringify(view));
    else sessionStorage.removeItem(key);
  } catch {
    // The current viewport still works when tab storage is unavailable.
  }
}
