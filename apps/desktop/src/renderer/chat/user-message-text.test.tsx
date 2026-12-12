import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ImagePlaceholder } from "../shared/image-preview.tsx";
import { missingImage } from "./user-message-text.tsx";

const src = "/api/attachments?chat=chat_1&path=%2Fsrv%2Fshot.png";

function answering(status: number): typeof fetch {
  return async () => new Response(null, { status });
}

test("an image the server no longer keeps reads as removed, and any other failure as failed", async () => {
  expect(await missingImage(src, answering(404))).toBe("removed");
  expect(await missingImage(src, answering(500))).toBe("failed");
  expect(await missingImage(src, answering(403))).toBe("failed");
  expect(
    await missingImage(src, async () => {
      throw new TypeError("offline");
    }),
  ).toBe("failed");
});

test("a removed image shows a placeholder saying so where the image was", () => {
  const markup = renderToStaticMarkup(
    <ImagePlaceholder name="shot.png" missing="removed" compact />,
  );

  expect(markup).toContain(">Image removed<");
  expect(markup).toContain('aria-label="shot.png was removed to save space"');
  expect(markup).not.toContain("failed to load");
});
