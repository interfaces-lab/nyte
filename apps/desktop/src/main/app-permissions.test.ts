import { expect, test } from "vitest";
import { guardAppSession } from "./app-permissions.ts";

type RequestHandler = (
  contents: unknown,
  permission: string,
  answer: (granted: boolean) => void,
) => void;
type CheckHandler = (contents: unknown, permission: string) => boolean;

function fakeSession() {
  const handlers: { request?: RequestHandler; check?: CheckHandler } = {};

  return {
    handlers,
    setPermissionRequestHandler: (handler: RequestHandler) => {
      handlers.request = handler;
    },
    setPermissionCheckHandler: (handler: CheckHandler) => {
      handlers.check = handler;
    },
  };
}

function asked(session: ReturnType<typeof fakeSession>, permission: string): boolean | undefined {
  let granted: boolean | undefined;

  session.handlers.request?.(null, permission, (answer) => {
    granted = answer;
  });

  return granted;
}

test("the app's windows get the permissions they use, and no handing a link to the OS", () => {
  const session = fakeSession();

  guardAppSession(session);

  expect(asked(session, "clipboard-sanitized-write")).toBe(true);
  expect(asked(session, "fullscreen")).toBe(true);
  for (const permission of [
    "openExternal",
    "media",
    "geolocation",
    "notifications",
    "clipboard-read",
  ]) {
    expect(asked(session, permission)).toBe(false);
    expect(session.handlers.check?.(null, permission)).toBe(false);
  }
  expect(session.handlers.check?.(null, "clipboard-sanitized-write")).toBe(true);
});
