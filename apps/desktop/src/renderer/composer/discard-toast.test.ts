import { nextDraft, textView } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, expect, test, vi } from "vitest";
import { discardDraft } from "./discard-toast.ts";
import { ComposerDrafts } from "./drafts.ts";

afterEach(() => vi.restoreAllMocks());

test("a deleted draft comes back whole with Undo, and an empty one goes without a word", () => {
  const add = vi.spyOn(toast, "add").mockReturnValue("text-discarded");
  const drafts = new ComposerDrafts();
  const view = textView("Half a plan");
  drafts.update("tab:a", (draft) => nextDraft(draft, { kind: "typed", document: view.document }));
  drafts.choose("tab:a", { model: { provider: "anthropic", id: "opus" } });
  const kept = drafts.read("tab:a");

  discardDraft("tab:a", () => undefined, drafts);
  expect(drafts.listedDrafts().has("a")).toBe(false);

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the handler takes no event
  add.mock.lastCall?.[0].actionProps?.onClick?.({} as never);
  expect(drafts.read("tab:a")).toEqual(kept);
  expect(drafts.listedDrafts().get("a")?.title).toBe("Half a plan");

  discardDraft("tab:empty", () => undefined, drafts);
  expect(add).toHaveBeenCalledTimes(1);
});
