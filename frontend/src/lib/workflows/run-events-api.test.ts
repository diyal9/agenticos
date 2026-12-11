import { beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api-client";
import { listTaskRunEvents, type WorkflowRunEvent } from "./run-events-api";

vi.mock("@/lib/api-client", () => ({ apiClient: { get: vi.fn() } }));

function event(seq: number, id = `event-${seq}`): WorkflowRunEvent {
  return {
    id,
    seq,
    kind: "node_dispatched",
    node_run_id: "actual-node-run",
    payload: { attempt_no: 1, future_field: { available: true } },
    created_at: "2026-12-10T12:00:00Z",
  };
}

beforeEach(() => vi.resetAllMocks());

it("reads all cursor pages, including a short page, until an empty unchanged cursor", async () => {
  const signal = new AbortController().signal;
  const entries = [event(1), event(2), { ...event(3), kind: "future_event", node_run_id: null }];
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: entries.slice(0, 2), next_cursor: "2" })
    .mockResolvedValueOnce({ items: entries.slice(2), next_cursor: "3" })
    .mockResolvedValueOnce({ items: [], next_cursor: "3" });
  expect(await listTaskRunEvents("run/one", signal)).toEqual(entries);
  expect(apiClient.get).toHaveBeenNthCalledWith(1, "/workflow-runs/run%2Fone/events", {
    params: { limit: "500" },
    signal,
  });
  expect(apiClient.get).toHaveBeenNthCalledWith(2, "/workflow-runs/run%2Fone/events", {
    params: { limit: "500", after: "2" },
    signal,
  });
  expect(apiClient.get).toHaveBeenCalledTimes(3);
});

it("accepts a genuinely empty stream without inventing events", async () => {
  vi.mocked(apiClient.get).mockResolvedValue({ items: [], next_cursor: null });
  expect(await listTaskRunEvents("empty")).toEqual([]);
  expect(apiClient.get).toHaveBeenCalledTimes(1);
});

it.each([null, "1"])(
  "refuses a missing or repeated cursor (%s) on a nonempty page",
  async (cursor) => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ items: [event(1)], next_cursor: "1" })
      .mockResolvedValueOnce({ items: [event(2)], next_cursor: cursor });
    await expect(listTaskRunEvents("r")).rejects.toThrow("WORKFLOW_EVENTS_CURSOR_STALLED");
    expect(apiClient.get).toHaveBeenCalledTimes(2);
  },
);

it("rejects cursor cycles rather than looping or silently truncating", async () => {
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: [event(1)], next_cursor: "1" })
    .mockResolvedValueOnce({ items: [event(2)], next_cursor: "2" })
    .mockResolvedValueOnce({ items: [event(3)], next_cursor: "1" });
  await expect(listTaskRunEvents("r")).rejects.toThrow("WORKFLOW_EVENTS_CURSOR_STALLED");
});

it.each([event(1, "other-id"), event(2, "event-1")])(
  "refuses overlapping sequence or event identity instead of duplicating the trace ($id/$seq)",
  async (overlap) => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ items: [event(1)], next_cursor: "1" })
      .mockResolvedValueOnce({ items: [overlap], next_cursor: "2" });
    await expect(listTaskRunEvents("r")).rejects.toThrow("WORKFLOW_EVENTS_SEQUENCE_INVALID");
  },
);

it("bounds an ever-growing read and does not return its partial result", async () => {
  let seq = 0;
  vi.mocked(apiClient.get).mockImplementation(async () => {
    seq += 1;
    return { items: [event(seq)], next_cursor: String(seq) };
  });
  await expect(listTaskRunEvents("r")).rejects.toThrow("WORKFLOW_EVENTS_PAGE_LIMIT");
  expect(apiClient.get).toHaveBeenCalledTimes(100);
});

it("preserves a later page's permission or transport refusal", async () => {
  const refusal = new Error("refused");
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: [event(1)], next_cursor: "1" })
    .mockRejectedValueOnce(refusal);
  await expect(listTaskRunEvents("r")).rejects.toBe(refusal);
});

it("accepts the real zero-based run_started event and continues from cursor zero", async () => {
  const first = { ...event(0), kind: "run_started", node_run_id: null, payload: {} };
  const next = event(1);
  vi.mocked(apiClient.get)
    .mockResolvedValueOnce({ items: [first], next_cursor: "0" })
    .mockResolvedValueOnce({ items: [next], next_cursor: "1" })
    .mockResolvedValueOnce({ items: [], next_cursor: "1" });
  expect(await listTaskRunEvents("real-zero-based")).toEqual([first, next]);
  expect(apiClient.get).toHaveBeenNthCalledWith(2, "/workflow-runs/real-zero-based/events", {
    params: { limit: "500", after: "0" },
    signal: undefined,
  });
});
