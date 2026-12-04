import { asId } from "@nyte-ai/schema";
import { expect, it } from "vitest";
import { memoryJournal, storedJournal } from "../src/send/stored.ts";
import type { Journaled } from "../src/send/stored.ts";

const HOST = asId<"host">("host-a");

const SEND: Journaled = {
  kind: "send",
  entry: {
    id: asId("receipt-1"),
    host: HOST,
    session: asId("session-1"),
    head: asId("main"),
    content: "Typed offline.",
    options: { delivery: "queue" },
    at: 20,
  },
};

const START: Journaled = {
  kind: "start",
  entry: {
    host: HOST,
    at: 10,
    input: { id: asId("session-2"), workspace: asId("workspace-1"), content: "Start this." },
  },
};

const SEND_KEY = '["host-a","receipt-1"]';

const START_KEY = '["host-a","session-2"]';

const SEND_TEXT =
  '{"v":1,"kind":"send","entry":{"id":"receipt-1","host":"host-a","session":"session-1","head":"main","content":"Typed offline.","options":{"delivery":"queue"},"at":20}}';

const START_TEXT =
  '{"v":1,"kind":"start","entry":{"host":"host-a","at":10,"input":{"id":"session-2","workspace":"workspace-1","content":"Start this."}}}';

it.each([
  {
    name: "a send and a start, oldest first",
    stored: { [SEND_KEY]: SEND_TEXT, [START_KEY]: START_TEXT },
    loaded: [START, SEND],
    left: [SEND_KEY, START_KEY],
  },
  {
    name: "another host's send, which it keeps",
    stored: { key: SEND_TEXT.replace('"host":"host-a"', '"host":"host-b"') },
    loaded: [],
    left: ["key"],
  },
  { name: "text that is not JSON", stored: { key: "{" }, loaded: [], left: [] },
  {
    name: "another version",
    stored: { key: SEND_TEXT.replace('"v":1', '"v":2') },
    loaded: [],
    left: [],
  },
  { name: "no version", stored: { key: SEND_TEXT.replace('"v":1,', "") }, loaded: [], left: [] },
  {
    name: "an unknown kind",
    stored: { key: SEND_TEXT.replace('"kind":"send"', '"kind":"edit"') },
    loaded: [],
    left: [],
  },
  {
    name: "a send without content",
    stored: { key: SEND_TEXT.replace('"content":"Typed offline.",', "") },
    loaded: [],
    left: [],
  },
  {
    name: "a start without content",
    stored: { key: START_TEXT.replace(',"content":"Start this."', "") },
    loaded: [],
    left: [],
  },
  {
    name: "a start without its host",
    stored: { key: START_TEXT.replace('"host":"host-a",', "") },
    loaded: [],
    left: [],
  },
])("the journal's storage reads $name", ({ stored, loaded, left }) => {
  const storage = memoryJournal();

  for (const [key, text] of Object.entries(stored)) storage.set(key, text);

  expect(storedJournal(storage).load(HOST)).toEqual(loaded);
  expect(storage.keys().toSorted()).toEqual(left);

  if (loaded.length === 0) return;
  const written = memoryJournal();

  for (const journaled of loaded) storedJournal(written).put(journaled);

  expect(Object.fromEntries(written.keys().map((key) => [key, written.get(key)]))).toEqual(stored);
});
