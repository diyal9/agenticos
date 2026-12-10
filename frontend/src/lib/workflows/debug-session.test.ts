import { beforeEach, describe, expect, it, vi } from "vitest";
import { graph, makeDefinition, node } from "@/components/workflows/validation/fixtures";

let sessions: typeof import("./debug-session");
const scope = { userId: "user", orgId: "org", workflowId: "flow", nodeId: "python" };

beforeEach(async () => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  vi.resetModules();
  sessions = await import("./debug-session");
});

describe("temporary node debug sessions", () => {
  it("restores raw and partially invalid input, source and execution identity after reload", async () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessions.writeNodeDebugSession(key, {
      inputText: '{"args":',
      inputMode: "fields",
      fieldDrafts: { "args.plan": "{" },
      sourceRunId: "full",
      result: {
        runId: "only-target",
        input: { value: 0, flag: false, empty: "", nothing: null },
        revision: 7,
        configSignature: "authored-config",
      },
      submission: { startedAt: "2026-12-09T12:00:00Z" },
    });
    vi.resetModules();
    const reloaded = await import("./debug-session");
    const snapshot = reloaded.readNodeDebugSession(key);
    expect(snapshot.persistent).toBe(true);
    expect(snapshot.session).toMatchObject({
      inputText: '{"args":',
      fieldDrafts: { "args.plan": "{" },
      sourceRunId: "full",
      result: { runId: "only-target", input: { value: 0, flag: false, empty: "", nothing: null } },
    });
    expect(snapshot.session.submission).toEqual({ startedAt: "2026-12-09T12:00:00Z" });
  });

  it("separates accounts, tenants, workflows and nodes and clears only the leaving account", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessions.writeNodeDebugSession(key, { inputText: "original" });
    for (const replacement of [
      { userId: "other" },
      { orgId: "other" },
      { workflowId: "other" },
      { nodeId: "other" },
    ]) {
      const different = sessions.nodeDebugSessionKey({ ...scope, ...replacement });
      expect(sessions.readNodeDebugSession(different).session).toEqual({});
    }
    const other = sessions.nodeDebugSessionKey({ ...scope, userId: "other" });
    sessions.writeNodeDebugSession(other, { inputText: "kept" });
    sessions.forgetNodeDebugSessions(scope.userId);
    expect(sessions.readNodeDebugSession(key).session).toEqual({});
    expect(sessions.readNodeDebugSession(other).session.inputText).toBe("kept");
    sessions.forgetNodeDebugSessions();
    expect(sessions.readNodeDebugSession(other).session).toEqual({});
  });

  it("keeps working in memory when storage refuses writes, and never keeps an older stored input", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessions.writeNodeDebugSession(key, { inputText: "old" });
    vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Denied", "QuotaExceededError");
    });
    sessions.writeNodeDebugSession(key, { inputText: "new" });
    expect(sessions.readNodeDebugSession(key)).toMatchObject({
      persistent: false,
      session: { inputText: "new" },
    });
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("does not persist credential-shaped input or unknown authentication properties", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessions.writeNodeDebugSession(key, { inputText: '{"args":{"password":"private"}}' });
    expect(sessions.readNodeDebugSession(key)).toMatchObject({
      persistent: false,
      session: { inputText: '{"args":{"password":"private"}}' },
    });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(
      sessions.parseNodeDebugSession({
        inputText: "safe",
        accessToken: "must not copy",
        result: { runId: "r", input: {}, revision: -1, configSignature: "x" },
      }),
    ).toEqual({ inputText: "safe" });
    expect(sessions.parseNodeDebugSession(null)).toEqual({});
    expect(
      sessions.parseNodeDebugSession({
        inputMode: "other",
        fieldDrafts: { bad: 4 },
        submission: { startedAt: "invalid" },
      }),
    ).toEqual({});
  });

  it("handles corrupt, oversized and inaccessible storage without losing the active in-memory form", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessionStorage.setItem(key, "not-json");
    expect(sessions.readNodeDebugSession(key).session).toEqual({});
    sessions.clearNodeDebugSession(key);
    const big = sessions.nodeDebugSessionKey({ ...scope, nodeId: "large" });
    sessionStorage.setItem(big, "x".repeat(256001));
    expect(sessions.readNodeDebugSession(big).session).toEqual({});
    expect(sessionStorage.getItem(big)).toBeNull();
    sessions.writeNodeDebugSession(big, { inputText: "x".repeat(256001) });
    expect(sessions.readNodeDebugSession(big).persistent).toBe(false);
    expect(sessions.readNodeDebugSession(null).hydrated).toBe(false);
    expect(sessions.serverNodeDebugSession().hydrated).toBe(false);
    const inaccessible = sessions.nodeDebugSessionKey({ ...scope, nodeId: "refused" });
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("Denied", "SecurityError");
    });
    sessions.writeNodeDebugSession(inaccessible, { inputText: "still editable" });
    expect(sessions.readNodeDebugSession(inaccessible)).toMatchObject({
      persistent: false,
      session: { inputText: "still editable" },
    });
    sessions.clearNodeDebugSession(inaccessible);
  });

  it("notifies other mounted views while preserving a stable unchanged snapshot", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    expect(sessions.readNodeDebugSession(key)).toBe(sessions.readNodeDebugSession(key));
    const listener = vi.fn();
    const unsubscribe = sessions.subscribeNodeDebugSessions(listener);
    sessions.writeNodeDebugSession(key, { inputText: "one" });
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    sessions.clearNodeDebugSession(key);
    expect(listener).toHaveBeenCalledOnce();
  });

  it("removes credential-shaped restored content and tolerates refusal during cleanup", () => {
    const key = sessions.nodeDebugSessionKey(scope);
    sessionStorage.setItem(
      key,
      JSON.stringify({
        result: {
          runId: "unsafe",
          input: { nested: [{ api_key: "private" }] },
          revision: null,
          configSignature: "x",
        },
      }),
    );
    expect(sessions.readNodeDebugSession(key).session).toEqual({});
    expect(sessionStorage.getItem(key)).toBeNull();
    vi.spyOn(sessionStorage, "removeItem").mockImplementation(() => {
      throw new Error("refused");
    });
    vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    sessions.writeNodeDebugSession(key, { inputText: "editable" });
    expect(sessions.readNodeDebugSession(key).session.inputText).toBe("editable");
    sessions.clearNodeDebugSession(key);
    sessions.forgetNodeDebugSessions();
    expect(sessions.readNodeDebugSession(key).session).toEqual({});
  });
});

describe("execution provenance", () => {
  it("ignores layout/name changes but distinguishes authored config, version and bindings", () => {
    const target = node("python", "code.python.simple", { code: "args['n']" });
    const original = graph({ entry: "python", nodes: [target] });
    const signature = sessions.nodeDebugConfigSignature(target, original);
    expect(
      sessions.nodeDebugConfigSignature(
        { ...target, label: "new name", layout: { x: 42, y: 7 } },
        original,
      ),
    ).toBe(signature);
    expect(
      sessions.nodeDebugConfigSignature({ ...target, config: { code: "args['n']+1" } }, original),
    ).not.toBe(signature);
    expect(
      sessions.nodeDebugConfigSignature({ ...target, definition_version: 2 }, original),
    ).not.toBe(signature);
    const bound = {
      ...original,
      bindings: [
        {
          target_node_id: "python",
          target_field: "args",
          source: { kind: "literal" as const, value: { n: 1 } },
        },
      ],
    };
    expect(sessions.nodeDebugConfigSignature(target, bound)).not.toBe(signature);
    const second = {
      target_node_id: "python",
      target_field: "another",
      source: { kind: "literal" as const, value: [1, 2] },
    };
    expect(
      sessions.nodeDebugConfigSignature(target, {
        ...bound,
        bindings: [...bound.bindings, second],
      }),
    ).toBe(
      sessions.nodeDebugConfigSignature(target, {
        ...bound,
        bindings: [second, ...bound.bindings],
      }),
    );
    expect(sessions.nodeDebugConfigSignature({ ...target, config: { a: 1, b: 2 } }, original)).toBe(
      sessions.nodeDebugConfigSignature({ ...target, config: { b: 2, a: 1 } }, original),
    );
  });

  it("recovers strict handler input from the graph, without confusing configuration or trigger payload", () => {
    const target = node("python", "code.python.simple", { code: "args" });
    const source = graph({
      entry: "python",
      nodes: [target],
      bindings: [
        {
          target_node_id: "python",
          target_field: "args",
          source: { kind: "literal", value: { flag: false, n: 0 } },
        },
        {
          target_node_id: "python",
          target_field: "code",
          source: { kind: "literal", value: "args" },
        },
      ],
    });
    const definition = makeDefinition({
      id: "code.python.simple",
      input_schema: { type: "object", properties: { args: { type: "object" } } },
    });
    expect(sessions.directInputFromGraph(source, "python", definition)).toEqual({
      args: { flag: false, n: 0 },
    });
    expect(sessions.directInputFromGraph(source, "python")).toEqual({
      args: { flag: false, n: 0 },
    });
    expect(
      sessions.directInputFromGraph(graph({ entry: "python", nodes: [target] }), "python"),
    ).toEqual({});
    expect(
      sessions.directInputFromGraph(
        { ...source, nodes: [target, node("trigger", "trigger.chat")], entry_node_id: "trigger" },
        "python",
      ),
    ).toBeNull();
    expect(
      sessions.directInputFromGraph(
        {
          ...source,
          bindings: [
            {
              target_node_id: "python",
              target_field: "args/notes",
              source: { kind: "literal", value: "a" },
            },
          ],
        },
        "python",
      ),
    ).toBeNull();
    expect(
      sessions.directInputFromGraph(
        {
          ...source,
          bindings: [
            {
              target_node_id: "python",
              target_field: "args",
              source: { kind: "node_output", node_id: "before", port: "out", field_path: [] },
            },
          ],
        },
        "python",
      ),
    ).toBeNull();
  });
});
