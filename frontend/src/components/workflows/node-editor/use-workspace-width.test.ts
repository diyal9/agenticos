import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { DEFAULT_WORKSPACE_WIDTH, useWorkspaceWidth, workspaceWidth } from "./use-workspace-width";

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it("clamps width and restores only a numeric layout preference", () => {
  expect(workspaceWidth(200)).toBe(340);
  expect(workspaceWidth(1200)).toBe(900);
  expect(workspaceWidth(700, 600)).toBe(528);
  sessionStorage.setItem("workflow-node-workspace-width:v2", "invalid");
  const hook = renderHook(() => useWorkspaceWidth());
  expect(hook.result.current.width).toBe(DEFAULT_WORKSPACE_WIDTH);
  act(() => hook.result.current.resizeBy(80));
  expect(hook.result.current.width).toBe(520);
  hook.unmount();
  expect(renderHook(() => useWorkspaceWidth()).result.current.width).toBe(520);
});

it("keeps resizing available when storage is denied", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const hook = renderHook(() => useWorkspaceWidth());
  act(() => hook.result.current.resizeBy(-1000));
  expect(hook.result.current.width).toBe(340);
});
