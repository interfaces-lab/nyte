import { describe, expect, it } from "vitest";
import { ServerError } from "@nyte-ai/sdk/server";
import { hostFileKey } from "../src/chat/reply-image-source.ts";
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
  const cached: { uri: string; key: string; name: string; size: number }[] = [];
  const upload = attachmentUpload({
    host: "studio",
    remember: (uri, key, name, size) => {
      expect(discarded).toEqual([]);
      cached.push({ uri, key, name, size });
    },
    url: (path) => `https://studio.tailnet.ts.net${path}`,
    put: (url, kept) => {
      puts.push({ url, file: kept });

      return answer === undefined
        ? Promise.reject(new Error("The network connection was lost."))
        : Promise.resolve(answer);
    },
    discard: (uri) => discarded.push(uri),
  });

  return { upload, puts, discarded, cached };
}

describe("attachmentUpload", () => {
  it("puts the file under the chat and deletes this app's copy once the server keeps it", async () => {
    const kept = {
      path: "chat_1/0b7e/photo 1.jpg",
      name: "photo 1.jpg",
      mime: "image/jpeg",
      size: 9,
    };
    const { upload, puts, discarded, cached } = server({ status: 201, body: kept });

    await expect(upload(request)).resolves.toEqual(kept);
    expect(discarded).toEqual([]);
    upload.stored?.(file);
    expect(puts).toEqual([
      {
        url: "https://studio.tailnet.ts.net/api/attachments?chat=chat_1&id=0b7e5c1e-2f5a-4b8e-9a51-3c2d1e0f9a8b&name=photo+1.jpg",
        file: "file:///kept/a/Photo.jpg",
      },
    ]);
    expect(discarded).toEqual(["file:///kept/a/Photo.jpg"]);
    expect(cached).toEqual([
      {
        uri: file.uri,
        key: hostFileKey(["studio", request.chat, kept.path]),
        name: kept.name,
        size: kept.size,
      },
    ]);
  });

  it("rejects with the server's refusal and keeps the copy", async () => {
    const { upload, discarded, cached } = server({
      status: 413,
      body: { code: "bad_request", message: "an upload may be up to 100 MB" },
    });
    const refused = upload(request);

    await expect(refused).rejects.toBeInstanceOf(ServerError);
    await expect(refused).rejects.toMatchObject({ code: "bad_request" });
    expect(discarded).toEqual([]);
    expect(cached).toEqual([]);
  });

  it("keeps documents out of the image cache", async () => {
    const kept = { path: "/chat/a.pdf", name: "a.pdf", mime: "application/pdf", size: 42 };
    const { upload, discarded, cached } = server({ status: 201, body: kept });
    await expect(
      upload({ ...request, file: { ...file, name: kept.name, uri: "file:///docs/a.pdf" } }),
    ).resolves.toEqual(kept);
    expect(cached).toEqual([]);
    expect(discarded).toEqual([]);
    upload.stored?.({ ...file, name: kept.name, uri: "file:///docs/a.pdf" });
    expect(discarded).toEqual(["file:///docs/a.pdf"]);
  });
});
