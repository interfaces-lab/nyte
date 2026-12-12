import { describe, expect, test } from "vitest";
import {
  CANVAS_MAX_HEIGHT,
  CANVAS_RUNTIME,
  CANVAS_STARTUP_CONTEXT,
  actRequest,
  errorNotification,
  initializeRequest,
  initializedNotification,
  libraryRequest,
  openLinkRequest,
  readHostMessage,
  renderNotification,
  sizeChangedNotification,
} from "@nyte-ai/canvas/protocol";
import {
  mobileHostContext,
  shellEffect,
  shellScript,
  startupScript,
} from "../src/chat/canvas-host.ts";
import { chatCanvases } from "../src/chat/canvas-reads.ts";

const posted = (message: unknown): string => JSON.stringify(message);

describe("shellEffect", () => {
  test("reads what the canvas shell posts", () => {
    expect(shellEffect(posted(initializeRequest(7, CANVAS_RUNTIME)))).toEqual({
      kind: "initialize",
      id: 7,
    });
    expect(shellEffect(posted(initializedNotification()))).toEqual({ kind: "ready" });
    expect(shellEffect(posted(sizeChangedNotification(320)))).toEqual({
      kind: "height",
      height: 320,
      scrolls: false,
    });
    expect(shellEffect(posted(openLinkRequest(3, "https://nyte.dev")))).toEqual({
      kind: "open-link",
      id: 3,
      url: "https://nyte.dev/",
    });
    expect(shellEffect(posted(libraryRequest("three")))).toEqual({
      kind: "library",
      name: "three",
    });
    expect(shellEffect(posted(errorNotification({ phase: "render", message: "boom" })))).toEqual({
      kind: "error",
      message: "boom",
    });
  });

  test("clamps a tall canvas and lets it scroll", () => {
    expect(shellEffect(posted(sizeChangedNotification(CANVAS_MAX_HEIGHT + 500)))).toEqual({
      kind: "height",
      height: CANVAS_MAX_HEIGHT,
      scrolls: true,
    });
  });

  test("ignores actions, junk and text that isn't JSON", () => {
    expect(shellEffect(posted(actRequest(1, "save", {})))).toBeUndefined();
    expect(shellEffect(posted({ jsonrpc: "2.0", method: "nope" }))).toBeUndefined();
    expect(shellEffect("{not json")).toBeUndefined();
  });
});

describe("scripts for the web view", () => {
  test("a render posted into the shell is a message event it can read", () => {
    const message = renderNotification({ runtime: CANVAS_RUNTIME, code: "x", title: "Chart" });
    const script = shellScript(message);

    expect(script).toContain(JSON.stringify(message));
    expect(readHostMessage(message)).toMatchObject({ kind: "render" });
  });

  test("the startup context names the phone and the scheme", () => {
    expect(startupScript("dark")).toContain(`window.${CANVAS_STARTUP_CONTEXT} = `);
    expect(mobileHostContext("dark")).toMatchObject({ theme: "dark", platform: "mobile" });
  });
});

describe("chatCanvases", () => {
  test("reads a canvas of its chat through canvas.read", async () => {
    const calls: unknown[] = [];
    const canvases = chatCanvases(
      {
        call: (method, params) => {
          calls.push([method, params]);

          // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub answering canvas.read.
          return Promise.resolve({
            canvas: "cv_1",
            call: "call_1",
            title: "Chart",
            runtime: CANVAS_RUNTIME,
            revision: 2,
            code: "x",
          }) as never;
        },
      },
      "chat_1",
    );

    await expect(canvases.read("cv_1")).resolves.toMatchObject({ revision: 2, code: "x" });
    expect(calls).toEqual([["canvas.read", { chat: "chat_1", canvas: "cv_1" }]]);
  });
});
