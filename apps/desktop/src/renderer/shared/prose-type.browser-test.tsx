import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { Prose } from "./prose.tsx";

const MESSAGE = "Text\n\n# Heading\n\n- Item\n\n> Quote\n\n```ts\ncode\n```\n\n| A |\n| - |\n| 1 |";

export async function run(): Promise<string> {
  const host = document.createElement("div");
  host.style.width = "688px";
  document.body.append(host);
  flushSync(() =>
    createRoot(host).render(
      <TooltipProvider>
        <Prose markdown={MESSAGE} />
      </TooltipProvider>,
    ),
  );

  return JSON.stringify(
    ["p", "h1", "ul", "blockquote", "figure", "[data-prose-table]"].map(
      (selector) => host.querySelector(selector)?.getBoundingClientRect().width,
    ),
  );
}
