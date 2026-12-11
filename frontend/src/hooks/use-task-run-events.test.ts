import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { listTaskRunEvents, type WorkflowRunEvent } from "@/lib/workflows/run-events-api";
import { useTaskRunEvents } from "./use-task-run-events";

vi.mock("@/lib/workflows/run-events-api", () => ({ listTaskRunEvents: vi.fn() }));

const clients: QueryClient[] = [];
function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}
function event(id: string): WorkflowRunEvent {
  return {
    id,
    seq: 1,
    kind: "run_started",
    node_run_id: null,
    payload: {},
    created_at: "2026-12-10T12:00:00Z",
  };
}
beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
  vi.useRealTimers();
});

it("reads a terminal run once and exposes an actual empty stream", async () => {
  vi.mocked(listTaskRunEvents).mockResolvedValue([]);
  const { result } = renderHook(() => useTaskRunEvents("run", false), { wrapper: wrapper() });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.events).toEqual([]);
  expect(result.current.error).toBeNull();
  expect(listTaskRunEvents).toHaveBeenCalledWith("run", expect.any(AbortSignal));
  vi.useFakeTimers();
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(listTaskRunEvents).toHaveBeenCalledTimes(1);
});

it("polls live events every two seconds and reads again when the same run ends", async () => {
  vi.useFakeTimers();
  vi.mocked(listTaskRunEvents)
    .mockResolvedValueOnce([event("start")])
    .mockResolvedValueOnce([event("start"), event("node")])
    .mockResolvedValue([event("start"), event("node"), event("end")]);
  const { result, rerender } = renderHook(({ live }) => useTaskRunEvents("run", live), {
    wrapper: wrapper(),
    initialProps: { live: true },
  });
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(result.current.events).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.events).toHaveLength(2);
  rerender({ live: false });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.events).toHaveLength(3);
  expect(listTaskRunEvents).toHaveBeenCalledTimes(3);
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(listTaskRunEvents).toHaveBeenCalledTimes(3);
});

it("does not carry another run's events into a cold historical run", async () => {
  let finish: (value: WorkflowRunEvent[]) => void = () => undefined;
  vi.mocked(listTaskRunEvents)
    .mockResolvedValueOnce([event("first")])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const { result, rerender } = renderHook(({ runId }) => useTaskRunEvents(runId, false), {
    wrapper: wrapper(),
    initialProps: { runId: "first-run" },
  });
  await waitFor(() => expect(result.current.events[0]?.id).toBe("first"));
  rerender({ runId: "second-run" });
  expect(result.current.isLoading).toBe(true);
  expect(result.current.events).toEqual([]);
  await act(async () => finish([event("second")]));
  await waitFor(() => expect(result.current.events[0]?.id).toBe("second"));
});

it("retains a refusal as an error and recovers on explicit retry", async () => {
  const refusal = new Error("not visible");
  vi.mocked(listTaskRunEvents)
    .mockRejectedValueOnce(refusal)
    .mockResolvedValueOnce([event("ok")]);
  const { result } = renderHook(() => useTaskRunEvents("run", false), { wrapper: wrapper() });
  await waitFor(() => expect(result.current.error).toBe(refusal));
  expect(result.current.events).toEqual([]);
  await act(async () => {
    await result.current.refetch();
  });
  await waitFor(() => expect(result.current.error).toBeNull());
  expect(result.current.events[0]?.id).toBe("ok");
});

it("makes a final read after a live failure, without repeatedly refetching a terminal run", async () => {
  vi.mocked(listTaskRunEvents)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce([event("end")]);
  const { result, rerender } = renderHook(({ live }) => useTaskRunEvents("run", live), {
    wrapper: wrapper(),
    initialProps: { live: true },
  });
  await waitFor(() => expect(result.current.error).not.toBeNull());
  rerender({ live: false });
  await waitFor(() => expect(result.current.events[0]?.id).toBe("end"));
  rerender({ live: false });
  expect(listTaskRunEvents).toHaveBeenCalledTimes(2);
});

it("does not fetch without a selected run", () => {
  const { result } = renderHook(() => useTaskRunEvents("", false), { wrapper: wrapper() });
  expect(result.current.events).toEqual([]);
  expect(listTaskRunEvents).not.toHaveBeenCalled();
});
