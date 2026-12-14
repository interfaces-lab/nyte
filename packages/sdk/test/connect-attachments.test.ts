import { expect, test } from "vitest";
import {
  attachmentUploader,
  attachmentUploadPath,
  attachmentUrl,
  uploadedFile,
  webSocketDial,
} from "../src/connect/index.ts";
import type { WebSocketLike } from "../src/connect/index.ts";
import { ServerError } from "../src/server/client.ts";
import type { StoreFile } from "../src/server/client.ts";

const landed = (name: string, mime: string): StoreFile => ({
  path: `/srv/attachments/chat_1/${name}`,
  name,
  mime,
  size: 3,
});

test("an upload is a PUT to /api/attachments naming the chat, a fresh UUID and the file's name", async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const put: typeof fetch = (input, init) => {
    seen.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      init,
    });

    return Promise.resolve(Response.json(landed("shot 1.png", "image/png")));
  };
  const file = new File(["png"], "shot 1.png", { type: "image/png" });

  const answered = await attachmentUploader("chat_1", put)(file);
  const url = new URL(seen[0]?.url ?? "", "http://host");

  expect(answered.path).toBe("/srv/attachments/chat_1/shot 1.png");
  expect(url.pathname).toBe("/api/attachments");
  expect(url.searchParams.get("chat")).toBe("chat_1");
  expect(url.searchParams.get("name")).toBe("shot 1.png");
  expect(url.searchParams.get("id")).toMatch(/^[0-9a-f-]{36}$/u);
  expect(seen[0]?.init?.method).toBe("PUT");
  expect(seen[0]?.init?.body).toBe(file);
});

test("a refused upload throws the server's message", async () => {
  const put: typeof fetch = () =>
    Promise.resolve(
      Response.json(
        { code: "bad_request", message: "an upload may be up to 100 MB" },
        { status: 413 },
      ),
    );

  await expect(attachmentUploader("chat_1", put)(new File(["x"], "big.bin"))).rejects.toThrow(
    "an upload may be up to 100 MB",
  );
});

test("a sent file's bytes come from GET /api/attachments with the chat and path", () => {
  expect(attachmentUrl("chat_1", "/srv/a b.png")).toBe(
    "/api/attachments?chat=chat_1&path=%2Fsrv%2Fa+b.png",
  );
});

test("an upload goes under the chat, its own id and the file's name, without a folder", () => {
  const url = new URL(
    attachmentUploadPath({
      chat: "chat_1",
      id: "6f1c1a52-1b2e-4c4f-9d43-6a2b8d1e0f11",
      name: "a b.png",
    }),
    "https://studio.tailnet.ts.net",
  );

  expect(url.pathname).toBe("/api/attachments");
  expect([...url.searchParams]).toEqual([
    ["chat", "chat_1"],
    ["id", "6f1c1a52-1b2e-4c4f-9d43-6a2b8d1e0f11"],
    ["name", "a b.png"],
  ]);
});

test("the answer to an upload is the server's file, or its refusal with the server's code", () => {
  const file = landed("a.png", "image/png");

  expect(uploadedFile({ status: 200, body: file })).toEqual(file);
  expect(() =>
    uploadedFile({ status: 409, body: { code: "conflict", message: "the upload ID is used" } }),
  ).toThrow(expect.objectContaining({ code: "conflict", message: "the upload ID is used" }));
  expect(() => uploadedFile({ status: 502, body: undefined })).toThrow(
    new ServerError("internal", "The server answered 502."),
  );
});

interface FakeSocket extends WebSocketLike {
  readonly url: string;
  readonly frames: unknown[];
}

function fakeSockets(): {
  readonly made: FakeSocket[];
  readonly create: (url: string) => FakeSocket;
} {
  const made: FakeSocket[] = [];

  return {
    made,
    create(url) {
      const socket: FakeSocket = {
        url,
        frames: [],
        readyState: 0,
        binaryType: "blob",
        send(data) {
          socket.frames.push(data);
        },
        close() {},
        addEventListener() {},
      };
      made.push(socket);

      return socket;
    },
  };
}

test("a WebSocket dial names the services it serves in the query, and sends bytes as array buffers", () => {
  const sockets = fakeSockets();
  const dial = webSocketDial("wss://studio.tailnet.ts.net/api/control", { create: sockets.create });

  dial();
  const serving = dial(["canvas", "browser"]);
  serving.binaryType = "arraybuffer";
  serving.send(new Uint8Array([1, 2, 3]).subarray(1));

  expect(sockets.made.map((socket) => socket.url)).toEqual([
    "wss://studio.tailnet.ts.net/api/control?patch=1",
    "wss://studio.tailnet.ts.net/api/control?serve=canvas&serve=browser&patch=1",
  ]);
  expect(sockets.made[1]?.binaryType).toBe("arraybuffer");
  expect(sockets.made[1]?.frames).toEqual([new Uint8Array([2, 3])]);
});
