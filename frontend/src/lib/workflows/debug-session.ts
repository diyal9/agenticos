import type { NodeDefinition, NodeInstance, WorkflowGraph } from "./types";

export interface NodeDebugResultSnapshot {
  runId: string;
  input: Record<string, unknown>;
  revision: number | null;
  configSignature: string;
}

export interface NodeDebugSession {
  inputText?: string;
  inputOrigin?: { kind: "manual" } | { kind: "run" | "preview"; runId: string };
  inputMode?: "fields" | "json";
  fieldDrafts?: Record<string, string>;
  sourceRunId?: string;
  result?: NodeDebugResultSnapshot;
  submission?: { startedAt: string };
}

export interface NodeDebugScope {
  userId: string;
  orgId: string;
  workflowId: string;
  nodeId: string;
}

interface SessionEnvelope {
  session: NodeDebugSession;
  persistent: boolean;
  hydrated: boolean;
}

const PREFIX = "agenticos:node-debug:v2:";
const MAX_SESSION_BYTES = 256_000;
const EMPTY: SessionEnvelope = { session: {}, persistent: false, hydrated: false };
const entries = new Map<string, SessionEnvelope>();
const listeners = new Set<() => void>();
const PRIVATE_FIELD =
  /^(authorization|access_token|refresh_token|password|api_key|secret_key|client_secret|cookie)$/i;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    // Private browsing and policy-controlled storage may refuse even the getter.
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

export function nodeDebugSessionKey(scope: NodeDebugScope): string {
  return (
    PREFIX +
    [scope.userId, scope.orgId, scope.workflowId, scope.nodeId].map(encodeURIComponent).join(":")
  );
}

/** Parse only the editor's own DTO, never authentication state or serialized errors. */
export function parseNodeDebugSession(value: unknown): NodeDebugSession {
  if (!record(value)) return {};
  const result: NodeDebugSession = {};
  if (typeof value.inputText === "string") result.inputText = value.inputText;
  if (record(value.inputOrigin)) {
    if (value.inputOrigin.kind === "manual") result.inputOrigin = { kind: "manual" };
    if (
      (value.inputOrigin.kind === "run" || value.inputOrigin.kind === "preview") &&
      typeof value.inputOrigin.runId === "string" &&
      value.inputOrigin.runId.length > 0
    )
      result.inputOrigin = { kind: value.inputOrigin.kind, runId: value.inputOrigin.runId };
  }
  if (value.inputMode === "fields" || value.inputMode === "json")
    result.inputMode = value.inputMode;
  if (typeof value.sourceRunId === "string" && value.sourceRunId.length > 0)
    result.sourceRunId = value.sourceRunId;
  if (
    record(value.submission) &&
    typeof value.submission.startedAt === "string" &&
    Number.isFinite(Date.parse(value.submission.startedAt))
  ) {
    result.submission = { startedAt: value.submission.startedAt };
  }
  if (
    record(value.fieldDrafts) &&
    Object.values(value.fieldDrafts).every((item) => typeof item === "string")
  ) {
    result.fieldDrafts = Object.fromEntries(
      Object.entries(value.fieldDrafts).map(([key, item]) => [key, item as string]),
    );
  }
  const run = value.result;
  if (
    record(run) &&
    typeof run.runId === "string" &&
    run.runId.length > 0 &&
    record(run.input) &&
    (run.revision === null ||
      (typeof run.revision === "number" && Number.isInteger(run.revision) && run.revision >= 0)) &&
    typeof run.configSignature === "string"
  ) {
    result.result = {
      runId: run.runId,
      input: run.input,
      revision: run.revision,
      configSignature: run.configSignature,
    };
  }
  return result;
}

function credentialData(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(credentialData);
  if (record(value))
    return Object.entries(value).some(
      ([key, item]) => PRIVATE_FIELD.test(key) || credentialData(item),
    );
  // A partially edited JSON object may not parse yet. Keep credential-shaped fields in memory only.
  return (
    typeof value === "string" &&
    /"(?:authorization|access_token|refresh_token|password|api_key|secret_key|client_secret|cookie)"\s*:/i.test(
      value,
    )
  );
}

export function subscribeNodeDebugSessions(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Stable external-store snapshot; result content itself is fetched through normal authorized APIs. */
export function readNodeDebugSession(key: string | null): SessionEnvelope {
  if (key === null) return EMPTY;
  const cached = entries.get(key);
  if (cached) return cached;
  const storage = browserStorage();
  let session: NodeDebugSession = {};
  let persistent = storage !== null;
  try {
    const raw = storage?.getItem(key);
    if (raw && new TextEncoder().encode(raw).length <= MAX_SESSION_BYTES) {
      session = parseNodeDebugSession(JSON.parse(raw));
      if (credentialData(session)) {
        session = {};
        storage?.removeItem(key);
      }
    } else if (raw) storage?.removeItem(key);
  } catch {
    // Corrupt or unavailable session storage must not prevent an in-memory test.
    persistent = false;
  }
  const entry = { session, persistent, hydrated: true };
  entries.set(key, entry);
  return entry;
}

export function serverNodeDebugSession(): SessionEnvelope {
  return EMPTY;
}

export function writeNodeDebugSession(key: string, patch: Partial<NodeDebugSession>): void {
  const session = parseNodeDebugSession({ ...readNodeDebugSession(key).session, ...patch });
  const storage = browserStorage();
  let persistent = false;
  try {
    const serialized = JSON.stringify(session);
    if (
      storage &&
      !credentialData(session) &&
      new TextEncoder().encode(serialized).length <= MAX_SESSION_BYTES
    ) {
      storage.setItem(key, serialized);
      persistent = true;
    } else storage?.removeItem(key);
  } catch {
    // Retain the current input and result in memory rather than silently restoring an older draft.
    try {
      storage?.removeItem(key);
    } catch {
      /* Storage was explicitly refused. */
    }
  }
  entries.set(key, { session, persistent, hydrated: true });
  emit();
}

export function clearNodeDebugSession(key: string): void {
  try {
    browserStorage()?.removeItem(key);
  } catch {
    /* Memory remains available. */
  }
  entries.set(key, { session: {}, persistent: browserStorage() !== null, hydrated: true });
  emit();
}

/** On explicit account/session loss, remove all of that account's temporary editor inputs. */
export function forgetNodeDebugSessions(userId?: string): void {
  const prefix = userId === undefined ? PREFIX : PREFIX + encodeURIComponent(userId) + ":";
  for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
  try {
    const storage = browserStorage();
    if (storage)
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index);
        if (key?.startsWith(prefix)) storage.removeItem(key);
      }
  } catch {
    /* Session loss still hides the previous account's in-memory view. */
  }
  emit();
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (record(value))
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}

/** Layout and labels do not change a handler's result; its authored inputs and policy do. */
export function nodeDebugConfigSignature(node: NodeInstance, graph: WorkflowGraph): string {
  return JSON.stringify(
    canonical({
      definition: node.definition_id,
      version: node.definition_version,
      config: node.config,
      policy: node.policy,
      disabled: node.disabled === true,
      bindings: graph.bindings
        .filter((binding) => binding.target_node_id === node.id)
        .map((binding) => canonical(binding))
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    }),
  );
}

/** A direct test stores supplied handler fields as literal bindings, not as trigger input. */
export function directInputFromGraph(
  graph: WorkflowGraph,
  nodeId: string,
  definition?: NodeDefinition,
): Record<string, unknown> | null {
  if (graph.nodes.length !== 1 || graph.entry_node_id !== nodeId || graph.nodes[0]?.id !== nodeId)
    return null;
  const input: Record<string, unknown> = {};
  const fields = definition?.input_schema?.properties;
  for (const binding of graph.bindings) {
    if (
      binding.target_node_id !== nodeId ||
      binding.source.kind !== "literal" ||
      binding.target_field.includes("/")
    )
      return null;
    // Direct snapshots retain static configuration bindings as well. They are not handler input.
    if (
      record(fields)
        ? !Object.hasOwn(fields, binding.target_field)
        : Object.hasOwn(graph.nodes[0].config, binding.target_field)
    )
      continue;
    Object.defineProperty(input, binding.target_field, {
      value: binding.source.value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return input;
}
