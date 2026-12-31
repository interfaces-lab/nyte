import { assert, describe, expect, test } from "vitest";
import { parseForm } from "../src/acp/elicitation.ts";
import type { Json } from "../src/read.ts";

function request(properties: Json, required?: string[]) {
  return {
    mode: "form",
    sessionId: "session",
    message: "Configure the build",
    requestedSchema: { type: "object", properties, required },
  };
}

const targets = [
  { const: "web-id", title: "Web", description: "Browser build" },
  { const: "app-id", title: "Mobile" },
];

const target = { type: "string", title: "Target", description: "Build what?", oneOf: targets };

const multi = { type: "array", title: "Platforms", items: { anyOf: targets } };

const text = { type: "string" };

describe("parseForm", () => {
  test("Antigravity asks in numeric order and splits selections and text across qN and qN_other", () => {
    const form = parseForm(
      request({ q10: target, q2_other: text, q10_other: text, q2: multi }),
      "antigravity",
    );
    assert.isDefined(form);
    const options = [{ label: "Web", description: "Browser build" }, { label: "Mobile" }];
    expect(form.questions).toEqual([
      { header: "Question 1", question: "Platforms", multiple: true, options },
      { header: "Target", question: "Build what?", options },
    ]);
    expect(form.respond([["Mobile", "Desktop", "Web"], ["Web"]])).toEqual({
      action: "accept",
      content: { q2: ["app-id", "web-id"], q2_other: "Desktop", q10: "web-id" },
    });
    expect(form.respond([["Web"], ["Desktop"]])).toEqual({
      action: "accept",
      content: { q2: ["web-id"], q10_other: "Desktop" },
    });
  });

  test("OpenCode preserves declared order and folds custom fields", () => {
    const form = parseForm(
      request({
        q10: target,
        q10_custom: { ...text, description: "Type your own answer", minLength: 1 },
        q1: multi,
        q1_custom: { ...text, description: "Add your own answer" },
        q2: { ...text, title: "Notes", description: "Anything else?" },
      }),
      "opencode",
    );
    assert.isDefined(form);
    expect(form.questions.map((question) => question.question)).toEqual([
      "Build what?",
      "Platforms",
      "Anything else?",
    ]);
    expect(form.respond([["Desktop"], ["Web", "TV"], ["Later"]])).toEqual({
      action: "accept",
      content: { q10_custom: "Desktop", q1: ["web-id"], q1_custom: "TV", q2: "Later" },
    });
    expect(form.respond([["Mobile"], ["Desktop"], []])).toEqual({
      action: "accept",
      content: { q10: "app-id", q1_custom: "Desktop" },
    });
  });

  test.each(["antigravity", "opencode", undefined] as const)(
    "%s never hides required or unrelated fields",
    (dialect) => {
      const form = parseForm(
        request({ q0: target, q0_custom: text, q0_other: text, notes_other: text }, [
          "q0_custom",
          "q0_other",
        ]),
        dialect,
      );
      assert.isDefined(form);
      expect(form.questions).toHaveLength(4);
      expect(form.respond([["Mobile"], ["a"], ["b"], ["c"]])).toEqual({
        action: "accept",
        content: { q0: "app-id", q0_custom: "a", q0_other: "b", notes_other: "c" },
      });
    },
  );

  test("generic forms keep schema order and map labels back to exact wire values", () => {
    const form = parseForm(
      request({
        q10: { type: "string", enum: ["fast", " slow "] },
        q2: { type: "array", items: { type: "string", enum: ["a", "b"] } },
        q2_other: text,
        q10_custom: text,
        ["__proto__"]: target,
      }),
      undefined,
    );
    assert.isDefined(form);
    expect(form.questions[0].options).toEqual([{ label: "fast" }, { label: "slow" }]);
    expect(form.questions[1].multiple).toBe(true);
    expect(form.respond([["slow"], ["b", "a", "b"], [], [], ["Mobile"]])).toStrictEqual({
      action: "accept",
      content: { q10: " slow ", q2: ["b", "a"], ["__proto__"]: "app-id" },
    });
  });

  test("a required choice cannot be replaced with companion text", () => {
    const form = parseForm(request({ q1: target, q1_other: text }, ["q1"]), "antigravity");
    assert.isDefined(form);
    expect(form.respond([["Desktop"]])).toEqual({ action: "cancel" });
    expect(form.respond([["Mobile"]])).toEqual({ action: "accept", content: { q1: "app-id" } });
  });

  test("uses numbered headers for prompts without titles and checks text bounds in code points", () => {
    const form = parseForm(
      request({ a: { ...text, description: "Who?" }, b: { ...text, minLength: 1, maxLength: 1 } }),
      undefined,
    );
    assert.isDefined(form);
    expect(form.questions).toEqual([
      { header: "Question 1", question: "Who?" },
      { header: "Question 2", question: "b" },
    ]);
    expect(form.respond([[], ["\u{10400}"]])).toEqual({
      action: "accept",
      content: { b: "\u{10400}" },
    });
    expect(form.respond([[], ["ab"]])).toEqual({ action: "cancel" });
  });

  test("asks the request message for a bare field and preserves typed text", () => {
    const form = parseForm(request({ instructions: text }));
    assert.isDefined(form);
    expect(form.questions[0]).toMatchObject({
      header: "Question",
      question: "Configure the build",
    });
    expect(form.respond([["  build\nfirst"]])).toEqual({
      action: "accept",
      content: { instructions: "  build\nfirst" },
    });
  });

  test("converts numbers and booleans, omits skipped fields and cancels missing required answers", () => {
    const form = parseForm(
      request(
        {
          jobs: { type: "integer" },
          ratio: { type: "number" },
          publish: { type: "boolean" },
          notes: text,
        },
        ["jobs", "publish"],
      ),
      undefined,
    );
    assert.isDefined(form);
    expect(form.questions[2].options).toEqual([{ label: "Yes" }, { label: "No" }]);
    expect(form.respond([["0"], ["1.5"], ["No"], []])).toEqual({
      action: "accept",
      content: { jobs: 0, ratio: 1.5, publish: false },
    });
    expect(form.respond([["2"], [], ["Yes"]])).toEqual({
      action: "accept",
      content: { jobs: 2, publish: true },
    });
    expect(form.respond([[], ["1"], ["Yes"]])).toEqual({ action: "cancel" });
    expect(form.respond([["2"]])).toEqual({ action: "cancel" });
  });

  test.each([
    [target, ["Other"]],
    [target, ["Mobile", "Web"]],
    [multi, ["Web", "Other"]],
    [{ ...multi, minItems: 2 }, ["Web", "Web"]],
    [{ ...multi, maxItems: 1 }, ["Web", "Mobile"]],
    [{ type: "boolean" }, ["maybe"]],
    [{ type: "number" }, ["Infinity"]],
    [{ type: "number" }, ["  "]],
    [{ type: "integer" }, ["1.5"]],
    [{ type: "integer" }, ["9007199254740993"]],
    [{ type: "number", minimum: 1 }, ["0"]],
    [{ ...text, maxLength: 3 }, ["long"]],
  ] as const)("cancels invalid answers to %j: %j", (field, answers) => {
    const form = parseForm(request({ field }, ["field"]));
    expect(form?.respond([answers])).toEqual({ action: "cancel" });
  });

  test("the schema type defaults to object only when omitted", () => {
    const properties = { field: target };
    const params = request(properties);
    const form = parseForm({ ...params, requestedSchema: { properties } }, undefined);
    expect(form?.respond([["Mobile"]])).toEqual({ action: "accept", content: { field: "app-id" } });
    expect(parseForm({ ...params, requestedSchema: { properties, type: null } })).toBeUndefined();
  });

  test("rejects unsupported requests and malformed schemas rather than asking a partial form", () => {
    const valid = request({ field: text });
    for (const invalid of [
      { ...valid, mode: "url" },
      { ...valid, sessionId: "" },
      { ...valid, message: 1 },
      { ...valid, requestedSchema: null },
      { ...valid, requestedSchema: { ...valid.requestedSchema, type: "array" } },
      { ...valid, requestedSchema: { ...valid.requestedSchema, properties: [] } },
      { ...valid, requestedSchema: { ...valid.requestedSchema, required: "field" } },
      request({ field: text }, ["unknown"]),
      request({ " ": text }),
      request({}),
    ]) {
      expect(parseForm(invalid)).toBeUndefined();
    }
  });

  test.each([
    null,
    { type: "object" },
    { ...text, title: 1 },
    { ...text, const: "fixed" },
    { ...text, oneOf: [{ title: false, const: "id" }] },
    { ...text, enum: ["one"], oneOf: targets },
    {
      ...text,
      oneOf: [
        { title: "First", const: "a" },
        { title: "Second", const: "a" },
      ],
    },
    { type: "array", items: text },
    { type: "array", items: { type: "number", enum: ["one"] } },
    { ...multi, minItems: 3 },
    { ...multi, maxItems: 0 },
    { ...multi, minItems: -1 },
    { ...text, enum: [] },
    { ...text, enum: ["a", 2] },
    { ...text, enum: ["a", " "] },
    { ...text, anyOf: targets },
    { ...text, oneOf: [{ title: "No value" }] },
  ])("rejects an unsupported or ambiguous field: %j", (invalid) => {
    expect(parseForm(request({ valid: text, invalid }), "antigravity")).toBeUndefined();
  });

  test("disambiguates duplicate labels even when another title matches the generated label", () => {
    const options = [
      { const: "id", title: "Same" },
      { const: "other", title: "Same" },
      { const: "third", title: "Same (2)" },
    ];
    const form = parseForm(
      request({
        one: { ...text, oneOf: options },
        many: { ...multi, items: { anyOf: options } },
      }),
    );
    assert.isDefined(form);
    const labels = form.questions[0].options?.map(({ label }) => label);
    assert.isDefined(labels);
    expect(new Set(labels).size).toBe(3);
    expect(form.questions[1].options).toEqual(form.questions[0].options);
    expect(form.respond([[labels[1]], [labels[2], labels[0]]])).toEqual({
      action: "accept",
      content: { one: "other", many: ["third", "id"] },
    });
  });

  test("applies the activity counts after merging companion fields", () => {
    const properties: Json = {};
    for (let i = 0; i < 32; i++) {
      properties[`q${i}`] = target;
      properties[`q${i}_other`] = text;
    }
    expect(parseForm(request(properties), "antigravity")?.questions).toHaveLength(32);
    expect(parseForm(request({ ...properties, extra: text }), "antigravity")).toBeUndefined();

    const choices = Array.from({ length: 32 }, (_, index) => String(index));
    expect(parseForm(request({ field: { ...text, enum: choices } }))).toBeDefined();
    expect(parseForm(request({ field: { ...text, enum: [...choices, "x"] } }))).toBeUndefined();
  });

  test("counts UTF-8 bytes across headers, prompts, labels and option descriptions", () => {
    const sized = (description: string) =>
      request({
        a: { ...text, title: "A", description: "B" },
        b: {
          ...text,
          title: "C",
          description: "D",
          oneOf: [{ const: "x", title: "EF", description }],
        },
      });
    const fits = "é".repeat(8192 - 3);
    expect(parseForm(sized(fits))).toBeDefined();
    expect(parseForm(sized(`${fits}x`))).toBeUndefined();
  });
});
