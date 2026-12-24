import { createElement } from "react";
import type { ReactElement } from "react";

const camel = (name: string): string =>
  name === "class" ? "className" : name.replaceAll(/-(\w)/gu, (_, letter: string) => letter.toUpperCase());

/** The shapes of one sprite symbol, drawn in place. */
export function SymbolShapes({
  sprite,
  name,
}: {
  readonly sprite: string;
  readonly name: string;
}): ReactElement {
  const start = sprite.indexOf(`id="${name}"`);
  const body = sprite.slice(sprite.indexOf(">", start) + 1, sprite.indexOf("</symbol>", start));
  const shapes = [...body.matchAll(/<(path|circle|rect|ellipse|polygon|line|polyline)\b([^>]*?)\/?>/gu)];

  return (
    <>
      {shapes.map(([, tag, attributes], index) =>
        createElement(tag ?? "path", {
          key: String(index),
          ...Object.fromEntries(
            [...(attributes ?? "").matchAll(/([\w-]+)="([^"]*)"/gu)].map(([, key, value]) => [
              camel(key ?? ""),
              value,
            ]),
          ),
        }),
      )}
    </>
  );
}
