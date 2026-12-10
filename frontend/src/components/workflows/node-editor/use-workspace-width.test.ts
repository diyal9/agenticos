import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PointerEvent } from "react";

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
  vi.spyOn(sessionStorage, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const hook = renderHook(() => useWorkspaceWidth());
  act(() => hook.result.current.resizeBy(-1000));
  expect(hook.result.current.width).toBe(340);
});

it("resizes only a primary-button drag, respects the canvas bounds and releases capture", () => {
  const root = document.createElement("div");
  Object.defineProperty(root, "clientWidth", { value: 600 });
  const panel = root.appendChild(document.createElement("aside"));
  const handle = panel.appendChild(document.createElement("div"));
  const capture = vi.fn();
  const release = vi.fn();
  Object.assign(handle, {
    setPointerCapture: capture,
    hasPointerCapture: () => true,
    releasePointerCapture: release,
  });
  const event = (x: number, button = 0, target = handle): PointerEvent<HTMLElement> => {
    const pointer = {
      pointerId: 7,
      pointerType: "mouse" as const,
      isPrimary: true,
      pressure: 0,
      tangentialPressure: 0,
      tiltX: 0,
      tiltY: 0,
      twist: 0,
      width: 1,
      height: 1,
    };
    const nativeEvent = Object.assign(
      new MouseEvent("pointermove", { clientX: x, button }),
      pointer,
      {
        altitudeAngle: 0,
        azimuthAngle: 0,
        persistentDeviceId: 0,
        getCoalescedEvents: () => [],
        getPredictedEvents: () => [],
      },
    );
    return {
      ...pointer,
      nativeEvent,
      currentTarget: target,
      target,
      type: nativeEvent.type,
      timeStamp: nativeEvent.timeStamp,
      bubbles: nativeEvent.bubbles,
      cancelable: nativeEvent.cancelable,
      defaultPrevented: nativeEvent.defaultPrevented,
      eventPhase: nativeEvent.eventPhase,
      isTrusted: nativeEvent.isTrusted,
      preventDefault: () => nativeEvent.preventDefault(),
      isDefaultPrevented: () => nativeEvent.defaultPrevented,
      stopPropagation: () => nativeEvent.stopPropagation(),
      isPropagationStopped: () => nativeEvent.cancelBubble,
      persist: vi.fn(),
      detail: nativeEvent.detail,
      view: { document, styleMedia: { type: "screen", matchMedium: () => false } },
      altKey: nativeEvent.altKey,
      button: nativeEvent.button,
      buttons: nativeEvent.buttons,
      clientX: nativeEvent.clientX,
      clientY: nativeEvent.clientY,
      ctrlKey: nativeEvent.ctrlKey,
      getModifierState: (key) => nativeEvent.getModifierState(key),
      metaKey: nativeEvent.metaKey,
      movementX: nativeEvent.movementX,
      movementY: nativeEvent.movementY,
      pageX: nativeEvent.pageX,
      pageY: nativeEvent.pageY,
      relatedTarget: nativeEvent.relatedTarget,
      screenX: nativeEvent.screenX,
      screenY: nativeEvent.screenY,
      shiftKey: nativeEvent.shiftKey,
    };
  };
  const hook = renderHook(() => useWorkspaceWidth());
  act(() => hook.result.current.onPointerMove(event(400)));
  expect(hook.result.current.width).toBe(440);
  act(() => hook.result.current.onPointerDown(event(500, 2)));
  expect(capture).not.toHaveBeenCalled();
  act(() => hook.result.current.onPointerDown(event(500)));
  expect(capture).toHaveBeenCalledWith(7);
  act(() => hook.result.current.onPointerMove(event(300)));
  expect(hook.result.current.width).toBe(528);
  act(() => hook.result.current.onPointerUp(event(300)));
  expect(release).toHaveBeenCalledWith(7);
  act(() => hook.result.current.onPointerMove(event(200)));
  expect(hook.result.current.width).toBe(528);
  const detached = document.createElement("div");
  act(() => hook.result.current.onPointerDown(event(500, 0, detached)));
  act(() => hook.result.current.onPointerMove(event(400, 0, detached)));
  expect(hook.result.current.width).toBe(628);
  act(() => hook.result.current.onPointerUp(event(400, 0, detached)));
});
