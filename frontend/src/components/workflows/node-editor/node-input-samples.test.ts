import { expect, it } from "vitest";
import { assembleMappedSample, nodeInputFields, mappedNodeInput } from "./node-input-samples";
import { mappingContractAt, mappingValueState } from "./node-field-mapping";
import { graph, node, makeDefinition, nodeOutputBinding } from "../validation/fixtures";

it("assembles nested paths and escaped keys without inventing slash-delimited properties", () => {
  const sources = [
    { path: ["nested", "count"], sample: 0 },
    { path: ["raw/path"], sample: false },
    { path: ["null"], sample: null },
  ];
  expect(assembleMappedSample(sources, { type: "object" })).toEqual({
    value: { nested: { count: 0 }, "raw/path": false, null: null },
    issue: undefined,
  });
  expect(assembleMappedSample([{ path: [], sample: "whole" }], { type: "string" }).value).toBe(
    "whole",
  );
});

it("refuses overlapping parent/child, duplicate and unsafe paths without changing their values", () => {
  for (const paths of [
    [[], ["child"]],
    [["child"], []],
    [["same"], ["same"]],
  ])
    expect(
      assembleMappedSample(
        paths.map((path) => ({ path, sample: 1 })),
        {},
      ).issue,
    ).toBe("mappingConflict");
  expect(assembleMappedSample([{ path: ["__proto__", "polluted"], sample: true }], {}).issue).toBe(
    "mappingPathUnsupported",
  );
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it("supports declared contiguous arrays and rejects gaps, invalid indices and unknown array contracts", () => {
  const schema = {
    type: "array",
    items: { type: "object", properties: { value: { type: "number" } } },
  };
  expect(
    assembleMappedSample(
      [
        { path: ["0", "value"], sample: 1 },
        { path: ["1", "value"], sample: 2 },
      ],
      schema,
    ),
  ).toEqual({ value: [{ value: 1 }, { value: 2 }], issue: undefined });
  for (const path of [["2", "value"], ["-1"], ["1001"]])
    expect(assembleMappedSample([{ path, sample: 1 }], schema)).toEqual({
      value: undefined,
      issue: "mappingPathUnsupported",
    });
  expect(assembleMappedSample([{ path: ["0"], sample: 1 }], {}).issue).toBe(
    "mappingPathUnsupported",
  );
  expect(assembleMappedSample([{ path: ["0"], sample: 1 }], { type: "object" }).value).toEqual({
    "0": 1,
  });
  expect(
    assembleMappedSample([{ path: ["nested", "1"], sample: 1 }], {
      type: "object",
      properties: { nested: { type: "array" } },
    }).issue,
  ).toBe("mappingPathUnsupported");
  expect(assembleMappedSample([{ path: ["0"], sample: null }], { type: "array" })).toEqual({
    value: [null],
    issue: undefined,
  });
});

it("keeps absent, null, unknown and declared type mismatch states separate", () => {
  expect(mappingValueState({}, undefined)).toBe("mappingMissing");
  expect(mappingValueState({ type: "string" }, null)).toBe("mappingNull");
  expect(mappingValueState({}, false)).toBe("mappingUnknown");
  for (const [schema, value] of [
    [{ type: "string" }, "text"],
    [{ type: "boolean" }, false],
    [{ type: "number" }, 0],
    [{ type: "integer" }, 1],
    [{ type: "array" }, []],
    [{ type: "object" }, {}],
  ] as const)
    expect(mappingValueState(schema, value)).toBe("mappingSampled");
  expect(mappingValueState({ type: "integer" }, 1.5)).toBe("mappingMismatch");
  expect(mappingValueState({ type: "object" }, [])).toBe("mappingMismatch");
});

it("resolves full nested optional and array schema paths without borrowing a parent's required flag", () => {
  const schema = {
    type: "object",
    required: ["nested"],
    properties: { nested: { anyOf: [{ $ref: "#/$defs/Nested" }, { type: "null" }] } },
    $defs: {
      Nested: {
        type: "object",
        properties: {
          count: { type: "integer" },
          rows: {
            type: "array",
            items: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
          },
        },
      },
    },
  };
  expect(mappingContractAt(schema, ["nested", "count"])).toEqual({
    schema: { type: "integer" },
    required: false,
  });
  expect(mappingContractAt(schema, ["nested", "rows", "0", "name"])).toEqual({
    schema: { type: "string" },
    required: true,
  });
  expect(mappingContractAt(schema, ["nested", "rows", "0"]).required).toBeUndefined();
  expect(mappingContractAt(schema, ["nested", "rows", "bad"])).toEqual({
    schema: {},
    required: undefined,
  });
  expect(mappingContractAt(schema, ["missing", "count"])).toEqual({
    schema: {},
    required: undefined,
  });
});

it("labels mixed previews from constants, pinned output and selected history individually", () => {
  const target = node("target", "code.python.simple");
  const source = node("source", "trigger.chat");
  const base = graph({
    entry: source.id,
    nodes: [{ ...source, pinned_output: { value: "pinned" } }, target],
    bindings: [nodeOutputBinding(target.id, "args/nested/count", source.id, "out", ["value"])],
  });
  const definition = makeDefinition({
    id: target.definition_id,
    input_schema: { type: "object", properties: { args: { type: "object" } } },
  });
  const fields = nodeInputFields(definition, target, base, {
    source: { runId: "history", output: { value: "history" }, error: null },
  });
  expect(mappedNodeInput(fields)).toEqual({ args: { nested: { count: "pinned" } } });
  expect(fields[0]?.sources[0]?.sampleKind).toBe("pinned");
  const missing = nodeInputFields(definition, target, { ...base, nodes: [source, target] }, {});
  expect(missing[0]?.sources[0]?.sampleKind).toBe("unavailable");
});
