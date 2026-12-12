import { describe, expect, it } from "vitest";
import type { StagedFile } from "../src/media/staged-files.ts";
import { localCopies, stagedMessage } from "../src/media/staged-message.ts";
import type { StagedPhoto } from "../src/media/staged-photos.ts";

const plain: StagedPhoto = { id: "a", original: { uri: "file:///kept/a/Photo.jpg" } };
const marked: StagedPhoto = {
  id: "b",
  original: { uri: "file:///kept/b/Photo.jpg" },
  markup: {
    drawn: { uri: "file:///kept/c/Photo.jpg" },
    marks: [
      { kind: "point", number: 1, x: 0.25, y: 0.504, comment: "This button" },
      { kind: "point", number: 2, x: 0.5, y: 0.5, comment: "  " },
      { kind: "stroke", ink: "red", points: [{ x: 0, y: 0 }] },
    ],
  },
};
const report: StagedFile = {
  id: "f",
  name: "report.pdf",
  mime: "application/pdf",
  size: 2048,
  uri: "file:///kept/f/report.pdf",
};

describe("stagedMessage", () => {
  it("sends photos then files, each as a local file, and a marked-up photo's drawing", () => {
    const message = stagedMessage({ text: "Look", photos: [plain, marked], files: [report] });

    expect(message.files).toEqual([
      { kind: "local", name: "photo-1.jpg", uri: "file:///kept/a/Photo.jpg" },
      { kind: "local", name: "photo-2.jpg", uri: "file:///kept/c/Photo.jpg" },
      { kind: "local", name: "report.pdf", uri: "file:///kept/f/report.pdf" },
    ]);
    expect(message.unsent).toEqual(["file:///kept/b/Photo.jpg"]);
  });

  it("follows the text with the comments on each photo, named as it is sent", () => {
    expect(stagedMessage({ text: "Look", photos: [plain, marked], files: [] }).text).toBe(
      "Look\n\nAnnotations on photo-2.jpg:\n1) at 25%,50%: This button",
    );
    expect(stagedMessage({ text: "", photos: [marked], files: [] }).text).toBe(
      "Annotations on photo-1.jpg:\n1) at 25%,50%: This button",
    );
  });

  it("keeps the text alone with nothing staged", () => {
    expect(stagedMessage({ text: "Hi", photos: [], files: [] })).toEqual({
      text: "Hi",
      files: [],
      unsent: [],
    });
  });
});

describe("localCopies", () => {
  it("names only the copies whose upload hasn't landed", () => {
    expect(
      localCopies([
        { kind: "local", id: "1", name: "a.jpg", uri: "file:///kept/a/a.jpg" },
        {
          kind: "uploaded",
          file: { path: "attachments/x/b.jpg", name: "b.jpg", mime: "image/jpeg", size: 1 },
        },
      ]),
    ).toEqual(["file:///kept/a/a.jpg"]);
    expect(localCopies(undefined)).toEqual([]);
  });
});
