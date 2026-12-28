import type { UploadFile } from "@nyte-ai/sdk/connect";
import { nextDraft } from "@nyte-ai/sdk/view";
import { resolveObjectURL } from "node:buffer";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { trackResources } from "../../../test/resource-balance.ts";
import type { ResourceBalance } from "../../../test/resource-balance.ts";
import { attachComposerFiles, readingImages } from "./composer-files.ts";
import { ComposerDrafts } from "./drafts.ts";

let balance: ResourceBalance;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  balance = trackResources();
});

afterEach(() => {
  balance.restore();
  vi.useRealTimers();
});

const upload: UploadFile = (file) =>
  Promise.resolve({
    path: `/srv/attachments/chat_a/${file.name}`,
    name: file.name,
    mime: file.type,
    size: file.size,
  });

async function pasted(
  name: string,
  bytes = 512 * 1024,
): Promise<Awaited<ReturnType<typeof attachComposerFiles>>["attachments"]> {
  const files = [
    { kind: "file" as const, file: new File([new Uint8Array(bytes)], name, { type: "image/png" }) },
  ];
  const attached = await attachComposerFiles({ files, reading: readingImages(files), upload });

  return attached.attachments;
}

test("a send that fails puts its images back still readable, and gives them back once forgotten", async () => {
  const drafts = new ComposerDrafts();
  const owner = "chat:chat_a";
  const attachments = await pasted("shot.png");

  drafts.update(owner, (draft) => nextDraft(draft, { kind: "attached", attachments }));
  const sentView = drafts.get(owner).composer;
  const settled = drafts.sending(sentView);

  drafts.update(owner, (draft) => nextDraft(draft, { kind: "sent" }));
  drafts.update(owner, (draft) => nextDraft(draft, { kind: "unsent", view: sentView }));
  settled();

  const [restored] = drafts.get(owner).composer.attachments;
  const url = restored?.kind === "image" ? restored.previewUrl : "";

  expect(resolveObjectURL(url)?.size).toBe(512 * 1024);

  drafts.forget(owner);
  vi.runOnlyPendingTimers();
  balance.expectBalanced();
});

test("a send that lands gives its images back once it settles", async () => {
  const drafts = new ComposerDrafts();
  const owner = "chat:chat_a";
  const attachments = await pasted("shot.png");

  drafts.update(owner, (draft) => nextDraft(draft, { kind: "attached", attachments }));
  const settled = drafts.sending(drafts.get(owner).composer);

  drafts.update(owner, (draft) => nextDraft(draft, { kind: "sent" }));
  expect(balance.held().map((held) => held.kind)).toContain("object URL");

  settled();
  vi.runOnlyPendingTimers();
  balance.expectBalanced();
});

test("a draft forgotten while its image's preview is read keeps no preview once the read lands", async () => {
  const reads: PromiseWithResolvers<string>[] = [];
  const drafts = new ComposerDrafts(undefined, {
    readPreview: () => {
      const read = Promise.withResolvers<string>();

      reads.push(read);

      return read.promise;
    },
  });

  balance.gauge("stored preview", () => drafts.previewCount());

  for (let index = 0; index < 4; index += 1) {
    const owner = `chat:chat_${String(index)}` as const;
    const attachments = await pasted(`shot-${String(index)}.png`, 192 * 1024);

    drafts.update(owner, (draft) => nextDraft(draft, { kind: "attached", attachments }));
    drafts.forget(owner);
    reads[index]?.resolve(`data:image/png;base64,${"A".repeat(256 * 1024)}`);
    await Promise.resolve();
  }

  vi.runOnlyPendingTimers();
  expect(reads).toHaveLength(4);
  balance.expectBalanced();
});
