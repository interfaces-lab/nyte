import "core-js/actual/array/to-sorted";
import "core-js/actual/typed-array/from-base64";
import "core-js/actual/typed-array/to-base64";
import { CryptoDigestAlgorithm, digest, getRandomValues, randomUUID } from "expo-crypto";

if (globalThis.crypto === undefined) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: { getRandomValues, randomUUID },
  });
}

if (globalThis.crypto.subtle === undefined) {
  Object.defineProperty(globalThis.crypto, "subtle", {
    configurable: true,
    value: {
      digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> {
        if (algorithm !== "SHA-256") {
          return Promise.reject(new Error(`Unsupported digest: ${JSON.stringify(algorithm)}`));
        }

        return digest(CryptoDigestAlgorithm.SHA256, data);
      },
    },
  });
}

if (typeof AbortSignal.prototype.throwIfAborted !== "function") {
  Object.defineProperty(AbortSignal.prototype, "throwIfAborted", {
    configurable: true,
    value(this: AbortSignal) {
      if (this.aborted) throw this.reason ?? new DOMException("Aborted", "AbortError");
    },
  });
}
