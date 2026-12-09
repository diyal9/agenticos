"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

const WIDTH_KEY = "workflow-node-workspace-width:v2";
export const DEFAULT_WORKSPACE_WIDTH = 440;

export function workspaceWidth(value: number, available = 1000): number {
  return Math.max(340, Math.min(value, 900, Math.max(340, available - 72)));
}

/** A layout preference only: input values and server data never enter this key. */
export function useWorkspaceWidth() {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(sessionStorage.getItem(WIDTH_KEY));
      return saved > 0 && Number.isFinite(saved) ? workspaceWidth(saved) : DEFAULT_WORKSPACE_WIDTH;
    } catch {
      return DEFAULT_WORKSPACE_WIDTH;
    }
  });
  const drag = useRef<{ start: number; width: number; available: number } | null>(null);
  useEffect(() => {
    try {
      sessionStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // Resizing still works when browser storage is unavailable.
    }
  }, [width]);
  return {
    width,
    resizeBy: (amount: number) => setWidth((current) => workspaceWidth(current + amount)),
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      drag.current = {
        start: event.clientX,
        width,
        available: event.currentTarget.parentElement?.parentElement?.clientWidth ?? 1000,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = drag.current;
      if (from) setWidth(workspaceWidth(from.width + from.start - event.clientX, from.available));
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      drag.current = null;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId))
        event.currentTarget.releasePointerCapture(event.pointerId);
    },
  };
}
