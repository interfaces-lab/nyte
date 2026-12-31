import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import { json } from "node:stream/consumers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachmentUploadPath, open, uploadedFile } from "../src/connect/index.ts";
import type { LocalFile, Upload } from "../src/connect/index.ts";
import { memoryOutbox } from "../src/connect/outbox.ts";
import { first } from "../src/server/client.ts";
import { localSocket } from "../src/server/node.ts";
import { SERVER_START_MS, startServer } from "../src/server/testing.ts";
import type { TestServer } from "../src/server/testing.ts";

describe("retrying a refused message", () => {
  let rig: TestServer;

  beforeAll(async () => {
    rig = await startServer();
  }, SERVER_START_MS);

  afterAll(async () => rig.stop());

  it("resumes the first unfinished upload and sends the same entry once", async () => {
    const stored = memoryOutbox();
    const attempts: string[] = [];
    const released: string[] = [];
    const put: Upload = async ({ chat, file }) => {
      attempts.push(file.id);
      const name = attempts.length === 2 ? "bad/name" : file.name;
      const path = attachmentUploadPath({ chat, id: file.id, name });
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        request({ socketPath: rig.socket, path, method: "PUT" }, resolve)
          .on("error", reject)
          .end(file.name);
      });
      return uploadedFile({ status: response.statusCode ?? 0, body: await json(response) });
    };
    const connection = open(localSocket(rig.socket), {
      outbox: stored,
      upload: Object.assign(put, {
        stored(file: LocalFile) {
          const saved = stored.load()[0]?.files?.[released.length];
          expect(saved).toMatchObject({ kind: "uploaded", file: { name: file.name } });
          released.push(file.name);
        },
      }),
    });
    try {
      const chat = `chat_${crypto.randomUUID()}` as const;
      const names = ["a.txt", "b.txt", "c.txt"];
      const id = connection.outbox.send({
        chat,
        create: {},
        text: "Compare",
        files: names.map((name) => ({ kind: "local", name, uri: `file:///${name}` })),
      });
      await expect.poll(() => connection.outbox.get()[0]?.state).toBe("refused");
      expect(released).toEqual(["a.txt"]);
      expect(stored.load()[0]?.files?.map((file) => file.kind)).toEqual([
        "uploaded",
        "local",
        "local",
      ]);
      connection.outbox.retry(id);
      connection.outbox.retry(id);
      expect(connection.outbox.get()).toMatchObject([{ id, state: "sending" }]);
      await expect.poll(() => connection.outbox.get()[0]?.state).toBe("sent");
      connection.outbox.retry(id);
      expect(connection.outbox.get()).toMatchObject([{ id, state: "sent" }]);
      expect(attempts).toHaveLength(4);
      expect(released).toEqual(names);
      expect(attempts[1]).toBe(attempts[2]);
      expect(new Set(attempts).size).toBe(3);
      expect(stored.load()).toEqual([]);
      const snapshot = await first(connection, "turns.watch", { chat });
      expect(snapshot?.turns).toMatchObject([
        { id, text: "Compare", files: names.map((name) => ({ name })) },
      ]);
      connection.outbox.discard(id);
      connection.outbox.retry(id);
      expect(connection.outbox.get()).toEqual([]);
    } finally {
      connection.close();
    }
  });
});
