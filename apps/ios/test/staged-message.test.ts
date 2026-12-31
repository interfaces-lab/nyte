import { describe, expect, it } from "vitest";
import { stagedMessage } from "../src/media/staged-message.ts";

describe("stagedMessage", () => {
  it("names each upload and its notes after the prepared image that gets sent", () => {
    const original = { uri: "file:///kept/one/Photo.png" };
    const second = { uri: "file:///kept/two/Photo.png" };
    const drawn = { uri: "file:///kept/three/Photo.jpg" };
    const message = stagedMessage({
      text: "Compare",
      photos: [
        { id: "first", original },
        {
          id: "second",
          original: second,
          markup: {
            drawn,
            marks: [{ kind: "point", x: 0.2, y: 0.25, number: 1, comment: "Align" }],
          },
        },
      ],
      files: [],
    });
    expect(message.files).toEqual([
      { kind: "local", name: "photo-1.png", uri: original.uri },
      { kind: "local", name: "photo-2.jpg", uri: drawn.uri },
    ]);
    expect(message.text).toBe("Compare\n\nAnnotations on photo-2.jpg:\n1) at 20%,25%: Align");
    expect(message.unsent).toEqual([second.uri]);
  });
});
