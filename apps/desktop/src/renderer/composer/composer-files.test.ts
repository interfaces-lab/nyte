import type { StoreFile } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import {
  NO_INTAKE,
  attachComposerFiles,
  attachmentUploader,
  attachmentUrl,
  nextIntake,
  takeFiles,
} from "./composer-files.ts";
import type { IntakeEvent, UploadFile } from "./composer-files.ts";

const landed = (name: string, mime: string): StoreFile => ({
  path: `/srv/attachments/chat_1/${name}`,
  name,
  mime,
  size: 3,
});

const uploadAll: UploadFile = (file) => Promise.resolve(landed(file.name, file.type));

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

test("images get a preview, other files a chip, both carry the uploaded path", async () => {
  const result = await attachComposerFiles({
    files: [
      { file: new File(["png"], "shot.png", { type: "image/png" }), kind: "file" },
      { file: new File(["md"], "notes.md", { type: "text/markdown" }), kind: "file" },
    ],
    upload: uploadAll,
  });

  expect(result.error).toBeUndefined();
  expect(result.attachments.map((item) => [item.kind, item.upload.path])).toEqual([
    ["image", "/srv/attachments/chat_1/shot.png"],
    ["file", "/srv/attachments/chat_1/notes.md"],
  ]);
  expect(result.attachments[0]?.kind === "image" && result.attachments[0].previewUrl).toMatch(
    /^blob:/u,
  );
});

test("a failed upload keeps the others and names the file with the reason", async () => {
  const result = await attachComposerFiles({
    files: [
      { file: new File(["a"], "ok.txt"), kind: "file" },
      { file: new File(["b"], "huge.mov"), kind: "file" },
    ],
    upload: (file) =>
      file.name === "huge.mov" ? Promise.reject(new Error("Too large.")) : uploadAll(file),
  });

  expect(result.attachments.map((item) => item.name)).toEqual(["ok.txt"]);
  expect(result.error).toBe("Couldn't upload huge.mov. Too large.");
});

test("a dropped folder isn't uploaded and says to mention it instead", async () => {
  const uploaded: string[] = [];
  const result = await attachComposerFiles({
    files: [{ file: new File([], "src"), kind: "folder" }],
    upload: (file) => {
      uploaded.push(file.name);

      return uploadAll(file);
    },
  });

  expect(uploaded).toEqual([]);
  expect(result.error).toBe("src is a folder; mention it with @ instead.");
});

test("taking files counts the read while it runs and attaches what landed", async () => {
  const events: IntakeEvent[] = [];
  const attached: string[] = [];

  const error = await takeFiles({
    files: [{ file: new File(["a"], "a.txt"), kind: "file" }],
    upload: uploadAll,
    signal: undefined,
    step: (event) => events.push(event),
    attach: (items) => attached.push(...items.map((item) => item.name)),
  });

  expect(error).toBeUndefined();
  expect(attached).toEqual(["a.txt"]);
  expect(events.map((event) => event.kind)).toEqual(["reading", "read", "settled"]);
  expect(events.reduce(nextIntake, NO_INTAKE)).toEqual(NO_INTAKE);
});
