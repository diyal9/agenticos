"use client";

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";

import { qk } from "@/lib/query-keys";
import { listTaskRunEvents } from "@/lib/workflows/run-events-api";

/** A real run's event snapshot, live-polled and read once more at its end. */
export function useTaskRunEvents(runId: string, live: boolean) {
  const query = useQuery({
    queryKey: qk.workflows.runEvents(runId),
    queryFn: ({ signal }) => listTaskRunEvents(runId, signal),
    enabled: Boolean(runId),
    retry: false,
    refetchInterval: live ? 2000 : false,
  });
  const previous = useRef<{ runId: string; live: boolean } | null>(null);
  const { refetch } = query;
  useEffect(() => {
    const last = previous.current;
    previous.current = { runId, live };
    // A poll immediately before the terminal status can miss its final events.
    // This also retries a failed live read; a failure never means an empty trace.
    if (runId && last?.runId === runId && last.live && !live) void refetch();
  }, [runId, live, refetch]);
  return { events: query.data ?? [], isLoading: query.isLoading, error: query.error, refetch };
}
