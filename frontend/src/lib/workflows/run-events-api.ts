import { apiClient } from "@/lib/api-client";

/** The existing WorkflowEventRead contract, not a model or tool span. */
export interface WorkflowRunEvent {
  id: string;
  seq: number;
  kind: string;
  node_run_id: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

interface WorkflowRunEventPage {
  items: WorkflowRunEvent[];
  next_cursor: string | null;
}

const PAGE_SIZE = 500;
const MAX_PAGES = 100;

/**
 * Read a complete event snapshot through the run's authorized cursor endpoint.
 * An empty page ends this read; its cursor normally stays unchanged. A failed,
 * stalled or unbounded read rejects instead of presenting a partial trace as complete.
 */
export async function listTaskRunEvents(
  runId: string,
  signal?: AbortSignal,
): Promise<WorkflowRunEvent[]> {
  const items: WorkflowRunEvent[] = [];
  const cursors = new Set<string>();
  const ids = new Set<string>();
  let after: string | null = null;
  // The persisted stream starts at seq=0 (the run_started event).
  let lastSeq = -1;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params: Record<string, string> = { limit: String(PAGE_SIZE) };
    if (after !== null) params.after = after;
    const next = await apiClient.get<WorkflowRunEventPage>(
      `/workflow-runs/${encodeURIComponent(runId)}/events`,
      { params, signal },
    );
    if (next.items.length === 0) return items;
    if (next.next_cursor === null || cursors.has(next.next_cursor)) {
      // i18n-exempt: protocol error code; the trace surface supplies localized retry copy.
      throw new Error("WORKFLOW_EVENTS_CURSOR_STALLED");
    }
    for (const entry of next.items) {
      if (entry.seq <= lastSeq || ids.has(entry.id)) {
        // i18n-exempt: protocol error code, never a user-facing trace entry.
        throw new Error("WORKFLOW_EVENTS_SEQUENCE_INVALID");
      }
      items.push(entry);
      ids.add(entry.id);
      lastSeq = entry.seq;
    }
    after = next.next_cursor;
    cursors.add(after);
  }
  // i18n-exempt: bounded-read failure code; no partial result is returned.
  throw new Error("WORKFLOW_EVENTS_PAGE_LIMIT");
}
