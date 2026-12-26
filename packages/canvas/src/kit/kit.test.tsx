import { props } from "@stylexjs/stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { kit } from "./index.ts";

const TONES = ["neutral", "info", "success", "warning", "danger"] as const;

test("a Callout takes every tone the kit's other parts take", () => {
  for (const tone of TONES) {
    expect(renderToStaticMarkup(<kit.Callout tone={tone}>Text</kit.Callout>)).toContain("<svg");
  }
});

test("a Tracker colours an info cell blue", () => {
  const cells = renderToStaticMarkup(
    <kit.Tracker label="Runs" data={TONES.map((tone) => ({ tone, label: tone }))} />,
  );
  const info = /<span[^>]*aria-label="info"[^>]*class="([^"]*)"/u.exec(cells)?.[1]?.split(" ");

  expect(info).toEqual(
    expect.arrayContaining(props(surfaceTheme.blue).className?.split(" ") ?? []),
  );
});
