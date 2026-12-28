import type { StoreFile } from "@nyte-ai/sdk/server";
import { expect, test } from "vitest";
import type { UploadFile } from "@nyte-ai/sdk/connect";
import {
  NO_INTAKE,
  attachComposerFiles,
  mentionComposerFiles,
  nextIntake,
  readingImages,
  takeFiles,
} from "./composer-files.ts";
import type { ComposerFile } from "./file-drop.ts";
import type { ComposerAttachment } from "./composer.tsx";
import type { IntakeEvent } from "./composer-files.ts";
import { trackResources } from "../../../test/resource-balance.ts";

const landed = (name: string, mime: string): StoreFile => ({
  path: `/srv/attachments/chat_1/${name}`,
  name,
  mime,
  size: 3,
});

const uploadAll: UploadFile = (file) => Promise.resolve(landed(file.name, file.type));

const attachAll = (files: readonly ComposerFile[], upload: UploadFile) =>
  attachComposerFiles({ files, reading: readingImages(files), upload });

test("a failed upload keeps the others and names the file with the reason", async () => {
  const result = await attachAll(
    [
      { file: new File(["a"], "ok.png", { type: "image/png" }), kind: "file" },
      { file: new File(["b"], "huge.png", { type: "image/png" }), kind: "file" },
    ],
    (file) =>
      file.name === "huge.png" ? Promise.reject(new Error("Too large.")) : uploadAll(file),
  );

  expect(result.attachments.map((item) => item.name)).toEqual(["ok.png"]);
  expect(result.error).toBe("Couldn’t upload huge.png. Too large.");
});

test("a failed upload doesn't hide that another file has to be saved first", async () => {
  const { error } = await attachAll(
    [
      { file: new File(["md"], "notes.md"), kind: "file" },
      { file: new File(["b"], "shot.png", { type: "image/png" }), kind: "file" },
    ],
    () => Promise.reject(new Error("Too large.")),
  );

  expect(error).toBe(
    "Couldn’t upload shot.png. Too large. Save notes.md to disk, then attach it again.",
  );
});

test("a file or folder with no path on disk isn't uploaded and asks to save it first", async () => {
  const uploaded: string[] = [];
  const result = await attachAll(
    [
      { file: new File([], "src"), kind: "folder" },
      { file: new File(["md"], "notes.md"), kind: "file" },
    ],
    (file) => {
      uploaded.push(file.name);

      return uploadAll(file);
    },
  );

  expect(uploaded).toEqual([]);
  expect(result.error).toBe("Save src, notes.md to disk, then attach them again.");
});

test("images stay to be attached, other files and folders on disk become mentions", () => {
  const shot = new File(["png"], "shot.png", { type: "image/png" });
  const notes = new File(["md"], "notes.md");
  const folder = new File([], "rex");
  const pasted = new File(["md"], "pasted.md");
  const paths = new Map([
    [shot, "/Users/me/shot.png"],
    [notes, "/Users/me/notes.md"],
    [folder, "/Users/me/rex"],
  ]);

  const result = mentionComposerFiles(
    [
      { file: shot, kind: "file" },
      { file: notes, kind: "file" },
      { file: folder, kind: "folder" },
      { file: pasted, kind: "file" },
    ],
    (file) => paths.get(file) ?? "",
  );

  expect(result.mentions.map((mention) => mention.kind === "file" && mention.file.path)).toEqual([
    "/Users/me/notes.md",
    "/Users/me/rex/",
  ]);
  expect(result.attach.map((entry) => entry.file.name)).toEqual(["shot.png", "pasted.md"]);
});

test("taking files shows each image while it uploads and attaches it under the same ID and preview", async () => {
  const events: IntakeEvent[] = [];
  const attached: ComposerAttachment[] = [];

  const error = await takeFiles({
    files: [{ file: new File(["a"], "a.png", { type: "image/png" }), kind: "file" }],
    upload: uploadAll,
    signal: undefined,
    step: (event) => events.push(event),
    attach: (items) => attached.push(...items),
  });

  const [reading] = events;
  expect(error).toBeUndefined();
  expect(events.map((event) => event.kind)).toEqual(["reading", "settled", "read"]);
  expect(attached).toMatchObject(
    reading?.kind === "reading"
      ? reading.images.map(({ id, previewUrl }) => ({ id, previewUrl }))
      : [],
  );
  expect(events.reduce(nextIntake, NO_INTAKE)).toEqual(NO_INTAKE);
  for (const item of attached) if (item.kind === "image") URL.revokeObjectURL(item.previewUrl);
});

test("a take aborted while it uploads attaches nothing and gives back its images' object URLs", async () => {
  const balance = trackResources();
  const controller = new AbortController();
  const attached: string[] = [];

  try {
    const taken = takeFiles({
      files: [
        {
          file: new File([new Uint8Array(512 * 1024)], "shot.png", { type: "image/png" }),
          kind: "file",
        },
      ],
      upload: uploadAll,
      signal: controller.signal,
      step: () => undefined,
      attach: (items) => attached.push(...items.map((item) => item.name)),
    });

    controller.abort();

    await expect(taken).rejects.toThrow(/abort/iu);
    expect(attached).toEqual([]);
    expect(balance.held().filter((held) => held.kind === "object URL")).toEqual([]);
  } finally {
    for (const held of balance.held()) {
      if (held.kind === "object URL") URL.revokeObjectURL(held.detail);
    }
    balance.restore();
  }
});
