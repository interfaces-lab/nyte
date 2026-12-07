import { describe, expect, it } from "vitest";
import { modelSections } from "../src/composer/model-sections.ts";
import type { ProviderListing } from "../src/composer/model-sections.ts";

function model(provider: string, id: string, name = id) {
  return { ref: { provider, id }, name };
}

const OPUS = model("anthropic", "opus", "Claude Opus");
const SONNET = model("anthropic", "sonnet", "Claude Sonnet");
const HAIKU = model("anthropic", "haiku", "Claude Haiku");
const GPT = model("openai", "gpt", "GPT");
const MINI = model("openai", "mini", "GPT Mini");
const GROK = model("grok", "grok", "Grok");
const MODELS = [OPUS, SONNET, HAIKU, GPT, MINI, GROK];

const PROVIDERS: ProviderListing[] = [
  { id: "anthropic", name: "Anthropic", signedIn: true, listings: { haiku: "hidden" } },
  { id: "openai", name: "OpenAI", signedIn: true, listings: { mini: "favorite" } },
  { id: "grok", name: "xAI", signedIn: false, listings: {} },
];

function shape(sections: ReturnType<typeof modelSections>) {
  return sections.map((section) => [section.label, section.models.map((m) => m.ref.id)]);
}

describe("modelSections", () => {
  it("pins the chosen model above Starred and the providers", () => {
    expect(shape(modelSections(MODELS, PROVIDERS, GPT.ref, ""))).toEqual([
      [undefined, ["gpt"]],
      ["Starred", ["mini"]],
      ["Anthropic", ["opus", "sonnet"]],
    ]);
  });

  it("pins a hidden or signed-out model and lists it nowhere else", () => {
    expect(shape(modelSections(MODELS, PROVIDERS, GROK.ref, ""))).toEqual([
      [undefined, ["grok"]],
      ["Starred", ["mini"]],
      ["Anthropic", ["opus", "sonnet"]],
      ["OpenAI", ["gpt"]],
    ]);

    expect(shape(modelSections(MODELS, PROVIDERS, MINI.ref, ""))[0]).toEqual([undefined, ["mini"]]);
  });

  it("drops headings when one section is left", () => {
    expect(shape(modelSections(MODELS, PROVIDERS, OPUS.ref, "claude"))).toEqual([
      [undefined, ["opus"]],
      [undefined, ["sonnet"]],
    ]);
  });

  it("searches the provider's name and leaves the pin out when it doesn't match", () => {
    expect(shape(modelSections(MODELS, PROVIDERS, OPUS.ref, "openai"))).toEqual([
      ["Starred", ["mini"]],
      ["OpenAI", ["gpt"]],
    ]);
  });

  it("lists every model under its provider id when the saved catalog has no providers", () => {
    expect(shape(modelSections([OPUS, GPT], [], undefined, ""))).toEqual([
      ["anthropic", ["opus"]],
      ["openai", ["gpt"]],
    ]);
  });
});
