import { expect, test } from "vitest";
import { advance } from "../scripts/revision.mjs";

const text = { type: "string" };
const object = (properties, required = []) => ({
  type: "object",
  properties,
  required,
});
const method = (params, result, callers = ["owner"]) => ({
  ...object({ params, result }, ["params", "result"]),
  callers,
});
const api = (properties, defs = {}) => ({
  properties,
  $defs: defs,
  services: { properties: {} },
  frames: {},
});

const ROW = object({ id: text, title: text }, ["id"]);
const before = api(
  {
    "chats.list": method(
      object({}),
      object({ rows: { type: "array", items: { $ref: "#/$defs/Row" } } }),
    ),
    "chats.pin": method(object({ chat: text }, ["chat"]), object({})),
    "engine.hello": method(object({}), object({}), ["engine"]),
  },
  { Row: ROW },
);
const start = {
  revision: 4,
  oldest_client: 2,
  oldest_server: 0,
  since: { "chats.pin": 3 },
};

test("prose and the engine's own methods don't make a revision", () => {
  const after = {
    ...before,
    properties: {
      ...before.properties,
      "chats.pin": {
        ...method(object({ chat: { ...text, description: "New words" } }, ["chat"]), object({})),
        description: "New words",
      },
      "engine.hello": method(object({ version: text }, ["version"]), object({}), ["engine"]),
    },
  };

  expect(advance(start, before, after).ledger).toBe(start);
});

test("something added keeps every older client and is known by the revision it came in", () => {
  const after = api(
    {
      ...before.properties,
      "chats.pin": method(object({ chat: text, quiet: text }, ["chat"]), object({})),
      "chats.settle": method(object({}), object({})),
    },
    { Row: object({ id: text, title: text, project: text }, ["id", "project"]) },
  );
  const { ledger } = advance(start, before, after);

  expect(ledger).toMatchObject({
    revision: 5,
    oldest_client: 2,
    since: { "Row.project": 5, "chats.pin": 3, "chats.pin.params.quiet": 5, "chats.settle": 5 },
  });
});

test("a call an older client can't make is refused by the server, so the client is still served", () => {
  const after = api(
    {
      "chats.list": before.properties["chats.list"],
      "chats.pin": method(object({ chat: text, rank: text }, ["chat", "rank"]), object({})),
    },
    { Row: ROW },
  );
  const { ledger, changes } = advance(start, before, after);

  expect(changes).toMatchObject({ changed: ["chats.pin"], misread: [] });
  expect(ledger).toMatchObject({ oldest_client: 2, since: { "chats.pin": 5 } });
});

test("an answer an older client would misread stops serving it", () => {
  const gone = api(before.properties, { Row: object({ title: text }) });
  const { ledger, changes } = advance(start, before, gone);

  expect(changes?.misread).toEqual(["Row.id"]);
  expect(ledger).toMatchObject({ oldest_client: 5, since: { "chats.list": 5 } });
});

test("a new kind in an answer is something clients draw as unsupported, not a break", () => {
  const kinds = (names) =>
    api({
      "tabs.list": method(
        object({ kind: { ...text, enum: names } }),
        object({ kind: { ...text, enum: names } }),
      ),
    });

  expect(advance(start, kinds(["a", "b"]), kinds(["a", "b", "c"])).ledger).toBe(start);
  expect(advance(start, kinds(["a", "b"]), kinds(["a"])).changes).toMatchObject({
    changed: ["tabs.list"],
    misread: [],
  });
});
