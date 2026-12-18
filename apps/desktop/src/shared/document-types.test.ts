import { expect, test } from "vitest";
import { CODE_CONTENT_TYPES, IMPORTED_CODE_TYPES } from "./document-types.ts";

test("no video type or extension is claimed, so Nyte never opens a .mts video", () => {
  const extensions = IMPORTED_CODE_TYPES.flatMap((type) => type.extensions);

  expect(CODE_CONTENT_TYPES).not.toContain("public.mpeg-2-transport-stream");
  expect(CODE_CONTENT_TYPES).not.toContain("public.avchd-mpeg-2-transport-stream");
  expect(extensions).not.toContain("mts");
});
