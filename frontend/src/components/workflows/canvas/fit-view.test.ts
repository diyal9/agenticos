import { getViewportForBounds } from "@xyflow/react";
import { describe, expect, it } from "vitest";

import {
  fitViewOptions,
  isShortFlow,
  minZoomFor,
  rememberViewport,
  savedViewport,
} from "./fit-view";

describe("fitViewOptions", () => {
  it.each([1080, 1560])("uses short-flow space without clipping at %spx", (width) => {
    const bounds = { x: 0, y: 0, width: 1425, height: 180 };
    const options = fitViewOptions(false, true, true);
    const view = getViewportForBounds(
      bounds,
      width,
      610,
      options.minZoom!,
      options.maxZoom!,
      options.padding!,
    );
    expect(bounds.width * view.zoom).toBeLessThanOrEqual(width);
    expect(18 * view.zoom).toBeGreaterThanOrEqual(12);
    expect(fitViewOptions(true, true, true).padding).toBe(0.15);
  });
  it.each([false, true])("fits a twenty-step flow on a phone (readOnly=%s)", (readOnly) => {
    const bounds = { x: 0, y: 0, width: 6000, height: 200 };
    const options = fitViewOptions(readOnly, true);
    const viewport = getViewportForBounds(
      bounds,
      320,
      600,
      options.minZoom!,
      options.maxZoom!,
      options.padding!,
    );
    expect(bounds.width * viewport.zoom).toBeLessThanOrEqual(320);
    expect(viewport.zoom).toBeGreaterThan(0);
  });

  it("keeps the legibility floor on a wide screen", () => {
    expect(fitViewOptions(false, false).minZoom).toBe(0.55);
    expect(fitViewOptions(true, false).minZoom).toBe(0.5);
  });

  it("lets a phone shrink the whole flow into view, editable or read-only", () => {
    expect(fitViewOptions(false, true)).toMatchObject({ padding: 0.2, minZoom: 0 });
    expect(fitViewOptions(true, true)).toMatchObject({ padding: 0.15, minZoom: 0 });
  });

  it("never lets the canvas zoom out less far than its own framing went", () => {
    expect(minZoomFor(false)).toBeLessThanOrEqual(fitViewOptions(true, false).minZoom!);
    expect(minZoomFor(true)).toBeLessThanOrEqual(fitViewOptions(false, true).minZoom!);
  });
});

it("frames six or fewer steps and restores only a valid manual viewport", () => {
  expect([0, 1, 4, 6, 7].map(isShortFlow)).toEqual([false, true, true, true, false]);
  const view = { x: -40, y: 20, zoom: 0.8 };
  rememberViewport("scope-a", view);
  expect(savedViewport("scope-a")).toEqual(view);
  expect(savedViewport("scope-b")).toBeNull();
  sessionStorage.setItem("scope-a", "invalid");
  expect(savedViewport("scope-a")).toBeNull();
  rememberViewport("scope-a", null);
  expect(sessionStorage.getItem("scope-a")).toBeNull();
});
