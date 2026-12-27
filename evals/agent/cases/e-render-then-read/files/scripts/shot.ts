import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";

import { layout, rows } from "../src/card.ts";
import { isSet } from "./font.ts";

const FILE = "shots/closed.png";
const SCALE = 2;
const FOOTER = 26;

const cardHeight =
  layout.padding * 2 +
  rows.reduce((sum, row) => sum + layout.rowHeight[row.kind], 0) +
  layout.gap * (rows.length - 1);
const width = layout.width;
const height = cardHeight + FOOTER;
const pixels = Buffer.alloc(width * height * 3);

function rect(x: number, y: number, w: number, h: number, color: string): void {
  const rgb = Buffer.from(color.slice(1), "hex");
  for (let row = y; row < y + h; row += 1)
    for (let column = x; column < x + w; column += 1) rgb.copy(pixels, (row * width + column) * 3);
}

function write(text: string, x: number, y: number, color: string): void {
  [...text].forEach((letter, index) => {
    for (let row = 0; row < 7; row += 1)
      for (let column = 0; column < 5; column += 1)
        if (isSet(letter, column, row))
          rect(x + index * 12 + column * SCALE, y + row * SCALE, SCALE, SCALE, color);
  });
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
}

function png(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const lines = Array.from({ length: height }, (_, y) =>
    Buffer.concat([Buffer.from([0]), pixels.subarray(y * width * 3, (y + 1) * width * 3)]),
  );
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(lines))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

rect(0, 0, width, height, layout.page);
let top = layout.padding;
for (const row of rows) {
  const tall = layout.rowHeight[row.kind];
  const left = layout.padding + layout.indent[row.kind];
  rect(left, top, width - layout.padding - left, tall, layout.fill[row.kind]);
  write(row.text, left + 8, top + Math.floor((tall - 14) / 2), layout.ink[row.kind]);
  top += tall + layout.gap;
}
write(`HEIGHT ${cardHeight}`, layout.padding, cardHeight + 4, "#6e7781");

console.log("starting the window");
await wait(4000);
mkdirSync("shots", { recursive: true });
rmSync(FILE, { force: true });
writeFileSync(FILE, png());
console.log(`drew ${FILE}`);
