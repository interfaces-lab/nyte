import { isDeepStrictEqual } from "node:util";

const DEFS = "#/$defs/";

function clientParts({ properties, services, frames }) {
  const forClients = ([, { callers }]) => callers.some((caller) => caller !== "engine");
  const methods = Object.entries(properties).filter(forClients);
  const callbacks = Object.entries(services.properties)
    .filter(forClients)
    .flatMap(([, service]) => Object.entries(service.properties));

  return {
    frames: { sent: {}, read: { frames } },
    ...Object.fromEntries([
      ...methods.map(
        ([
          name,
          {
            properties: { params, ...read },
          },
        ]) => [name, { sent: { params }, read }],
      ),
      ...callbacks.map(
        ([
          name,
          {
            properties: { result, ...read },
          },
        ]) => [name, { sent: { result }, read }],
      ),
    ]),
  };
}

export function advance(ledger, before, after) {
  const was = clientParts(before);
  const is = clientParts(after);
  const fields = new Set();
  const misread = new Set();
  const resolve = ({ $defs }, schema = {}) =>
    schema.$ref === undefined ? schema : $defs[schema.$ref.slice(DEFS.length)];

  const walk = (left, right, path, toServer, { broken, seen }) => {
    const at = right?.$ref?.slice(DEFS.length) ?? path;

    if (right?.$ref !== undefined) {
      if (seen.has(at)) return;
      seen.add(at);
    }
    const { description: _, properties = {}, required = [], ...old } = resolve(before, left);
    const { description: __, ...next } = resolve(after, right);
    const { properties: nextProperties = {}, required: nextRequired = [], ...kept } = next;
    const { enum: names, items, additionalProperties: values, oneOf = [], ...rest } = old;
    const {
      enum: nextNames,
      items: nextItems,
      additionalProperties: nextValues,
      oneOf: nextOneOf = [],
      ...nextRest
    } = kept;
    const narrower = nextNames !== undefined && !names?.every((name) => nextNames.includes(name));
    const wider = names !== undefined && nextNames === undefined;

    if (!isDeepStrictEqual(rest, nextRest) || (toServer ? narrower : wider)) broken.add(at);

    for (const name of Object.keys({ ...properties, ...nextProperties })) {
      const field = `${at}.${name}`;
      const known = name in properties;
      const needed = required.includes(name);
      const needs = nextRequired.includes(name);

      if (!(name in nextProperties)) {
        if (toServer || needed) broken.add(field);
        continue;
      }
      if (known) walk(properties[name], nextProperties[name], field, toServer, { broken, seen });
      if (known && needed === needs) continue;
      if (toServer ? needs : needed) broken.add(field);
      else fields.add(field);
    }
    if (items ?? nextItems) walk(items, nextItems, at, toServer, { broken, seen });
    if (typeof (values || nextValues) === "object") {
      walk(values, nextValues, at, toServer, { broken, seen });
    }
    for (const index of Object.keys({ ...oneOf, ...nextOneOf })) {
      walk(oneOf[index], nextOneOf[index], at, toServer, { broken, seen });
    }
  };

  const removed = Object.keys(was).filter((name) => !(name in is));
  const added = Object.keys(is).filter((name) => !(name in was));
  const changed = Object.keys(is).filter((name) => {
    if (!(name in was)) return false;
    const sent = { broken: new Set(), seen: new Set() };
    const read = { broken: new Set(), seen: new Set() };

    for (const [side, found] of Object.entries({ sent, read })) {
      for (const part of Object.keys({ ...was[name][side], ...is[name][side] })) {
        const parts = [was[name][side][part], is[name][side][part]];

        walk(...parts, `${name}.${part}`, side === "sent", found);
      }
    }
    for (const field of read.broken) misread.add(field);

    return sent.broken.size + read.broken.size > 0;
  });
  const names = [...added, ...changed, ...fields];
  const changes = { added, removed, changed, misread: [...misread], fields: [...fields] };

  if (names.length + removed.length === 0) return { ledger, changes };
  const revision = ledger.revision + 1;
  const since = { ...ledger.since, ...Object.fromEntries(names.map((name) => [name, revision])) };

  return {
    changes,
    ledger: {
      revision,
      oldest_client: misread.size > 0 ? revision : ledger.oldest_client,
      oldest_server: ledger.oldest_server,
      since: Object.fromEntries(
        Object.entries(since)
          .filter(([name]) => !removed.includes(name))
          .toSorted(([left], [right]) => (left < right ? -1 : 1)),
      ),
    },
  };
}
