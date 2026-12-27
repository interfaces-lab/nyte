#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";

const binary = brotliDecompressSync(
  readFileSync(join(import.meta.dirname, "oxlint.darwin-arm64.node")),
);
await import(`data:text/javascript;base64,${binary.toString("base64")}`);
