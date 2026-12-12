import { describe, expect, it } from "vitest";
import { ServerError } from "@nyte-ai/sdk/server";
import type { HostAnswer } from "../src/computers/host-http.ts";
import { attachmentUpload } from "../src/media/attachment-upload.ts";

const file = {
  kind: "local" as const,
  id: "0b7e5c1e-2f5a-4b8e-9a51-3c2d1e0f9a8b",
  name: "photo 1.jpg",
  uri: "file:///kept/a/Photo.jpg",
};
const request = { chat: "chat_1", file, signal: new AbortController().signal };

function server(answer: HostAnswer | undefined) {
  const puts: { url: string; file: string }[] = [];
  const discarded: string[] = [];
  const upload = attachmentUpload({
    url: (path) => `https://studio.tailnet.ts.net${path}`,
    put: (url, kept) => {
      puts.push({ url, file: kept });

      return answer === undefined
        ? Promise.reject(new Error("The network connection was lost."))
        : Promise.resolve(answer);
    },
    discard: (uri) => discarded.push(uri),
  });

  return { upload, puts, discarded };
}

describe("attachmentUpload", () => {
  it("puts the file under the chat and deletes this app's copy once the server keeps it", async () => {
    const kept = {
      path: "chat_1/0b7e/photo 1.jpg",
      name: "photo 1.jpg",
      mime: "image/jpeg",
      size: 9,
    };
    const { upload, puts, discarded } = server({ status: 201, body: kept });

    await expect(upload(request)).resolves.toEqual(kept);
    expect(puts).toEqual([
      {
        url: "https://studio.tailnet.ts.net/api/attachments?chat=chat_1&id=0b7e5c1e-2f5a-4b8e-9a51-3c2d1e0f9a8b&name=photo+1.jpg",
        file: "file:///kept/a/Photo.jpg",
      },
    ]);
    expect(discarded).toEqual(["file:///kept/a/Photo.jpg"]);
  });

  it("rejects with the server's refusal and keeps the copy", async () => {
    const { upload, discarded } = server({
      status: 413,
      body: { code: "bad_request", message: "an upload may be up to 100 MB" },
    });
    const refused = upload(request);

    await expect(refused).rejects.toBeInstanceOf(ServerError);
    await expect(refused).rejects.toMatchObject({ code: "bad_request" });
    expect(discarded).toEqual([]);
  });

  it("rejects with what went wrong when the server wasn't reached, so the outbox tries again", async () => {
    const { upload, discarded } = server(undefined);

    await expect(upload(request)).rejects.not.toBeInstanceOf(ServerError);
    expect(discarded).toEqual([]);
  });
});
