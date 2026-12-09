import { describe, expect, it } from "vitest";
import { graph, makeDefinition, node, nodeOutputBinding } from "../validation/fixtures";
import { nodeInputFields } from "./node-input-samples";
import {
  debugFieldKind,
  debugInputControls,
  debugInputValue,
  fillMissingDebugInput,
  parseDebugInput,
  withDebugInputValue,
} from "./debug-input-model";
import { debugInputProblems, debugProblemKind, normalizedDebugField } from "./node-debug-problems";

describe("debug input editing", () => {
  it("recognizes a declared nullable string before any sample is available and preserves null input", () => {
    expect(
      debugFieldKind({
        path: ["text"],
        schema: { anyOf: [{ type: "string" }, { type: "null" }] },
        sample: undefined,
        required: false,
      }),
    ).toBe("text");
    expect(parseDebugInput('{"text":null}')).toEqual({ text: null });
  });
  it("distinguishes declared required and optional children from undeclared binding children", () => {
    const step = node("python", "code.python.simple");
    const definition = makeDefinition({
      id: step.definition_id,
      input_schema: {
        type: "object",
        properties: {
          args: {
            type: "object",
            properties: { requiredChild: { type: "string" }, optionalChild: { type: "string" } },
            required: ["requiredChild"],
          },
        },
      },
    });
    const draft = graph({
      entry: step.id,
      nodes: [step],
      bindings: [nodeOutputBinding(step.id, "args/notes", "source", "out", ["notes"])],
    });
    const controls = debugInputControls(nodeInputFields(definition, step, draft, {}));
    expect(controls.map((control) => [control.path.join("."), control.required])).toEqual([
      ["args.requiredChild", true],
      ["args.optionalChild", false],
      ["args.notes", undefined],
    ]);
    expect(
      debugInputControls(
        nodeInputFields(
          {
            ...definition,
            input_schema: {
              type: "object",
              properties: { args: { type: "object", properties: { notes: { type: "string" } } } },
            },
          },
          step,
          draft,
          {},
        ),
      ).map((control) => control.path),
    ).toEqual([["args", "notes"]]);
  });
  it("expands authored object children without inventing properties from script text", () => {
    const step = node("python", "code.python.simple");
    const definition = makeDefinition({
      id: step.definition_id,
      input_schema: {
        type: "object",
        properties: { args: { type: "object" }, prompt: { type: "string" } },
      },
    });
    const draft = graph({
      entry: step.id,
      nodes: [step],
      bindings: [
        nodeOutputBinding("python", "args/notes", "source", "out", ["notes"]),
        nodeOutputBinding("python", "args/plan", "source", "out", ["plan"]),
      ],
    });
    const controls = debugInputControls(
      nodeInputFields(definition, step, draft, {
        source: { runId: "r", output: { notes: "hello", plan: { count: 0 } }, error: null },
      }),
    );
    expect(controls.map((c) => c.path)).toEqual([["args", "notes"], ["args", "plan"], ["prompt"]]);
    expect(debugFieldKind(controls[0]!)).toBe("text");
    expect(debugFieldKind(controls[1]!)).toBe("json");
    expect(debugFieldKind(controls[2]!)).toBe("text");
  });
  it("edits child values immutably and fills absent keys only", () => {
    const input = { args: { notes: "", plan: null, enabled: false, count: 0 } };
    expect(
      fillMissingDebugInput(input, {
        args: { notes: "sample", plan: { a: 1 }, enabled: true, count: 4, extra: [] },
      }),
    ).toEqual({ args: { notes: "", plan: null, enabled: false, count: 0, extra: [] } });
    expect(withDebugInputValue(input, ["args", "notes"], "new")).toEqual({
      args: { notes: "new", plan: null, enabled: false, count: 0 },
    });
    expect(input.args.notes).toBe("");
    expect(withDebugInputValue({}, ["args", "plan"], false)).toEqual({ args: { plan: false } });
    expect(withDebugInputValue({}, ["prompt"], 0)).toEqual({ prompt: 0 });
    expect(withDebugInputValue(input, [], 4)).toBe(input);
    expect(debugInputValue(input, ["args", "count"])).toBe(0);
    expect(debugInputValue(input, ["args"])).toBe(input.args);
    expect(debugInputValue({ args: null }, ["args", "notes"])).toBeUndefined();
  });
  it("requires an object envelope while preserving valid null and falsy values inside", () => {
    for (const text of ["{", "[]", "null", "false", "0", '"text"'])
      expect(parseDebugInput(text)).toBeNull();
    expect(parseDebugInput('{"args":{"n":0,"v":false,"empty":"","null":null}}')).toEqual({
      args: { n: 0, v: false, empty: "", null: null },
    });
  });
  it("validates declared root types and leaves unknown business diagnostics alone", () => {
    const definition = makeDefinition({
      id: "x",
      input_schema: {
        type: "object",
        properties: {
          args: { type: "object" },
          name: { type: "string" },
          n: { type: "integer" },
          enabled: { type: "boolean" },
          items: { type: "array" },
          optional: { anyOf: [{ type: "object" }, { type: "null" }] },
        },
        required: ["name"],
      },
    });
    expect(
      debugInputProblems(definition, { args: 0, n: 1.5, enabled: 0, items: {}, optional: null }),
    ).toEqual({
      args: "expectedObject",
      name: "requiredField",
      n: "expectedNumber",
      enabled: "expectedBoolean",
      items: "expectedArray",
    });
    expect(debugInputProblems(definition, { name: 0, n: Infinity })).toEqual({
      name: "expectedString",
      n: "expectedNumber",
    });
    expect(debugInputProblems({ ...definition, input_schema: null }, {})).toEqual({});
    expect(
      debugProblemKind("Input should be a valid integer, unable to parse string as an integer"),
    ).toBe("expectedNumber");
    expect(debugProblemKind("Business object missing a string label")).toBe("invalidField");
    expect(debugProblemKind("Field required")).toBe("requiredField");
    expect(debugProblemKind("Input should be a valid boolean")).toBe("expectedBoolean");
    expect(debugProblemKind("Input should be a valid list")).toBe("expectedArray");
    expect(debugProblemKind("Input should be a valid string")).toBe("expectedString");
    expect(debugProblemKind("Enter an object")).toBe("expectedObject");
    expect(normalizedDebugField("step.input.args.plan")).toBe("args.plan");
    expect(normalizedDebugField("input.args")).toBe("args");
  });
});
