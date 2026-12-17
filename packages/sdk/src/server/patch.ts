/**
 * Applies a stream event patch (binary tag 9) to the previous event of the same call. The base is
 * never changed: what the patch leaves alone keeps its identity, and a patch that changes nothing
 * returns the base itself. Throws when the patch doesn't fit the base.
 */
export function applyPatch(base: unknown, patch: unknown): unknown {
  if (!Array.isArray(patch)) throw new Error("not a patch");
  switch (patch[0]) {
    case 0:
      return patch[1];
    case 1:
      return patchObject(base, patch[1], patch[2], patch[3]);
    case 2:
      return patchArray(base, patch[1], patch[2], patch[3], patch[4]);
    case 3:
      return patchString(base, patch[1], patch[2], patch[3]);
  }
  throw new Error("not a patch");
}

type JSONObject = Record<string, unknown>;

function plainObject(value: unknown): value is JSONObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function put(out: JSONObject, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    out[key] = value;
  }
}

function patchObject(base: unknown, members: unknown, removed: unknown, order: unknown): unknown {
  if (!plainObject(base) || !plainObject(members)) throw new Error("not an object patch");
  const gone = Array.isArray(removed) && removed.length > 0 ? new Set<unknown>(removed) : undefined;

  if (gone === undefined && order === undefined) {
    let out: JSONObject | undefined;
    for (const key in members) {
      if (!Object.hasOwn(members, key)) continue;
      const had = Object.hasOwn(base, key);
      const before = had ? base[key] : undefined;
      const after = applyPatch(before, members[key]);
      if (had && after === before) continue;
      out ??= { ...base };
      put(out, key, after);
    }
    return out ?? base;
  }

  let changed = gone !== undefined;
  let added = 0;
  const patched: JSONObject = {};
  for (const key in members) {
    if (!Object.hasOwn(members, key)) continue;
    const had = Object.hasOwn(base, key);
    const before = had ? base[key] : undefined;
    const after = applyPatch(before, members[key]);
    if (!had) added += 1;
    if (!had || after !== before) changed = true;
    put(patched, key, after);
  }

  const baseKeys = Object.keys(base);
  const out: JSONObject = {};
  if (order === undefined) {
    if (!changed) return base;
    for (const key of baseKeys) {
      if (gone?.has(key)) continue;
      put(out, key, Object.hasOwn(patched, key) ? patched[key] : base[key]);
    }
    if (added > 0) {
      for (const key in patched) {
        if (Object.hasOwn(patched, key) && !Object.hasOwn(base, key)) put(out, key, patched[key]);
      }
    }
    return out;
  }

  if (!Array.isArray(order)) throw new Error("not an object patch");
  for (let i = 0; i < order.length; i++) {
    const key: unknown = order[i];
    if (typeof key !== "string") throw new Error("not an object patch");
    if (key !== baseKeys[i]) changed = true;
    put(out, key, Object.hasOwn(patched, key) ? patched[key] : base[key]);
  }
  return changed ? out : base;
}

function index(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function patchArray(
  base: unknown,
  from: unknown,
  count: unknown,
  members: unknown,
  tail: unknown,
): unknown {
  if (!Array.isArray(base) || !index(from) || !index(count)) {
    throw new Error("not an array patch");
  }
  if (members !== undefined && !plainObject(members)) throw new Error("not an array patch");
  if (tail !== undefined && !Array.isArray(tail)) throw new Error("not an array patch");

  const hasTail = tail !== undefined && tail.length > 0;
  const sameSpan = from === 0 && count === base.length;
  if (sameSpan && !hasTail && members === undefined) return base;

  let out: unknown[] | undefined =
    sameSpan && !hasTail ? undefined : base.slice(from, from + count);
  if (members !== undefined) {
    for (const key in members) {
      if (!Object.hasOwn(members, key)) continue;
      const i = Number(key);
      const before = out !== undefined ? out[i] : base[i];
      const after = applyPatch(before, members[key]);
      if (after !== before) {
        out ??= base.slice();
        out[i] = after;
      }
    }
  }
  if (out === undefined) return base;
  if (hasTail) {
    for (let i = 0; i < tail.length; i++) out.push(tail[i]);
  }
  return out;
}

function patchString(base: unknown, from: unknown, count: unknown, tail: unknown): unknown {
  if (typeof base !== "string" || typeof tail !== "string" || !index(from) || !index(count)) {
    throw new Error("not a string patch");
  }
  if (from === 0 && count === base.length) return tail === "" ? base : base + tail;
  return base.slice(from, from + count) + tail;
}
