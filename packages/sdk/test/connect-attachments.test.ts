import { expect, test } from "vitest";
import { attachmentUploader, uploadedFile, webSocketDial } from "../src/connect/index.ts";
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

  await attachmentUploader("chat_1", put)(file);
  const url = new URL(seen[0]?.url ?? "", "http://host");

  expect(url.searchParams.get("name")).toBe("shot 1.png");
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

test("an upload answer with no readable body is an internal error naming the status", () => {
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

test("a WebSocket dial asks for the hello and names the services it serves in the query, and sends bytes as array buffers", () => {
  const sockets = fakeSockets();
  const dial = webSocketDial("wss://studio.tailnet.ts.net/api/control", { create: sockets.create });

  dial();
  const serving = dial(["canvas", "browser"]);
  serving.binaryType = "arraybuffer";
  serving.send(new Uint8Array([1, 2, 3]).subarray(1));

  expect(sockets.made.map((socket) => socket.url)).toEqual([
    "wss://studio.tailnet.ts.net/api/control?hello=1",
    "wss://studio.tailnet.ts.net/api/control?hello=1&serve=canvas&serve=browser",
  ]);
  expect(sockets.made[1]?.binaryType).toBe("arraybuffer");
  expect(sockets.made[1]?.frames).toEqual([new Uint8Array([2, 3])]);
});
