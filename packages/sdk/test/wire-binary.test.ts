import { describe, expect, test } from "vitest";
import {
  createBinaryDecoder,
  createBinaryEncoder,
  createRequestDecoder,
  lzCompress,
  lzDecompress,
  TAG_REQUEST_DEF,
  TAG_REQUEST_REF,
  TAG_TEXT_APPEND,
  TAG_TEXT_DEF,
} from "../src/wire/binary.ts";

describe("mobile binary control wire codec", () => {
  test("interns methods and text streams, batches frames, and compresses payloads", () => {
    const encoder = createBinaryEncoder();
    const decoder = createBinaryDecoder();
    const requestDecoder = createRequestDecoder();

    const req1 = encoder.encodeRequest(1, "head.read", { session: "s1", head: "main", tail: 30 });
    const req2 = encoder.encodeRequest(2, "head.read", { session: "s1", head: "main", tail: 30 });
    expect([req1[0], req2[0]]).toEqual([TAG_REQUEST_DEF, TAG_REQUEST_REF]);
    expect(req2.byteLength).toBeLessThan(req1.byteLength);
    expect(requestDecoder.decode(req1)).toEqual({
      id: "1",
      method: "head.read",
      payload: { session: "s1", head: "main", tail: 30 },
    });
    expect(requestDecoder.decode(req2).method).toBe("head.read");

    const responsePayload = {
      session: "s1",
      messages: Array.from({ length: 30 }, (_, index) => ({
        id: `msg_${index}`,
        text: `Message ${index}: checking WebSocket framing, keyboard handling, and tailnet latency.`,
      })),
    };
    const jsonBytes = new TextEncoder().encode(
      JSON.stringify({ type: "response", id: "1", payload: responsePayload }),
    ).byteLength;
    const response = encoder.encodeResponse(1, responsePayload);
    expect(response.byteLength).toBeLessThan(jsonBytes * 0.45);
    expect(decoder.decode(response)).toEqual({
      kind: "response",
      id: "1",
      payload: responsePayload,
    });

    expect(decoder.decode(encoder.encodeError(9, { code: "not_found" }))).toEqual({
      kind: "error",
      id: "9",
      error: { code: "not_found" },
    });

    const token1 = encoder.encodeEvent({
      seq: 100,
      runtime: { part: "part_01JABCDEF123456", run: "run_01J", version: 1, append: "café 🚀 " },
    });
    const token2 = encoder.encodeEvent({
      seq: 101,
      runtime: { part: "part_01JABCDEF123456", run: "run_01J", version: 2, append: "world" },
    });
    expect([token1[0], token2[0]]).toEqual([TAG_TEXT_DEF, TAG_TEXT_APPEND]);
    expect(decoder.decode(encoder.encodeBatch([token1, token2]))).toEqual({
      kind: "batch",
      frames: [
        {
          kind: "event",
          seq: 100,
          runtime: { part: "part_01JABCDEF123456", run: "run_01J", version: 1, append: "café 🚀 " },
        },
        {
          kind: "event",
          seq: 101,
          runtime: { part: "part_01JABCDEF123456", run: "run_01J", version: 2, append: "world" },
        },
      ],
    });
  });

  test("lzCompress / lzDecompress round-trips repetitive JSON and rejects corrupt distance", () => {
    const sample = new TextEncoder().encode(
      JSON.stringify(
        Array.from({ length: 40 }, (_, i) => ({
          id: `row_${i}`,
          workspace: "ws_nyte_ios",
          content: "Repeated payload structure typical of chat transcripts and session lists.",
        })),
      ),
    );
    const compressed = lzCompress(sample);
    expect(compressed).toBeDefined();

    if (compressed !== undefined) {
      expect(compressed.byteLength).toBeLessThan(sample.byteLength * 0.25);
      expect(lzDecompress(compressed)).toEqual(sample);
    }

    expect(() => lzDecompress(new Uint8Array([10, 0, 0, 0, 0x00, 0x00, 0x00]))).toThrow(
      "Corrupt compressed control frame.",
    );
  });
});
