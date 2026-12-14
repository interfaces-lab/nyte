/**
 * Applies a stream event patch (binary tag 9) to the previous event of the same call. The base is
 * never changed: what the patch leaves alone keeps its identity, and a patch that changes nothing
 * returns the base itself. Throws when the patch doesn't fit the base.
 */
export function applyPatch(base: unknown, patch: unknown): unknown {
  if (!Array.isArray(patch)) throw new Error("not a patch");
  switch (patch[0]) {
    case 0:
      if (patch.length !== 2) break;
      return patch[1];
    case 1:
      if (patch.length < 2 || patch.length > 4) break;
      return patchObject(base, patch[1], patch[2], patch[3]);
    case 2:
      if (patch.length < 3 || patch.length > 5) break;
      return patchArray(base, patch[1], patch[2], patch[3], patch[4]);
    case 3:
      if (patch.length !== 4) break;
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
  let gone: Set<string> | undefined;
  if (removed !== undefined) {
    if (!Array.isArray(removed)) throw new Error("not an object patch");
    for (const key of removed) {
      if (typeof key !== "string" || !Object.hasOwn(base, key) || Object.hasOwn(members, key)) {
        throw new Error("bad removed key");
      }
      (gone ??= new Set()).add(key);
    }
  }

  let changed = gone !== undefined;
  let added = 0;
  const patched: JSONObject = {};
  for (const key of Object.keys(members)) {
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
      for (const key of Object.keys(patched)) {
        if (!Object.hasOwn(base, key)) put(out, key, patched[key]);
      }
    }
    return out;
  }

  if (!Array.isArray(order) || order.length !== baseKeys.length - (gone?.size ?? 0) + added) {
    throw new Error("bad key order");
  }
  for (let i = 0; i < order.length; i++) {
    const key: unknown = order[i];
    if (typeof key !== "string" || Object.hasOwn(out, key)) throw new Error("bad key order");
    if (key !== baseKeys[i]) changed = true;
    if (Object.hasOwn(patched, key)) put(out, key, patched[key]);
    else if (Object.hasOwn(base, key) && !gone?.has(key)) put(out, key, base[key]);
    else throw new Error("bad key order");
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
  if (!Array.isArray(base) || !index(from) || !index(count) || from + count > base.length) {
    throw new Error("not an array patch");
  }
  if (members !== undefined && !plainObject(members)) throw new Error("not an array patch");
  if (tail !== undefined && !Array.isArray(tail)) throw new Error("not an array patch");

  let changed = from !== 0 || count !== base.length || (tail !== undefined && tail.length > 0);
  const out: unknown[] = base.slice(from, from + count);
  if (members !== undefined) {
    for (const key of Object.keys(members)) {
      const i = Number(key);
      if (!index(i) || i >= count || String(i) !== key) throw new Error("bad array index");
      const before = out[i];
      const after = applyPatch(before, members[key]);
      if (after !== before) {
        out[i] = after;
        changed = true;
      }
    }
  }
  if (!changed) return base;
  if (tail !== undefined) for (const value of tail) out.push(value);
  return out;
}

function patchString(base: unknown, from: unknown, count: unknown, tail: unknown): unknown {
  if (
    typeof base !== "string" ||
    typeof tail !== "string" ||
    !index(from) ||
    !index(count) ||
    from + count > base.length
  ) {
    throw new Error("not a string patch");
  }
  if (from === 0 && count === base.length) return tail === "" ? base : base + tail;
  return base.slice(from, from + count) + tail;
}
