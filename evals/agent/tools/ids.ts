const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;

/** Says how an ID doesn't fit, in the words Nyte's server has for it, or nothing when it does. */
export function findIdMisfit(
  tool: string,
  field: string,
  kind: { readonly name: "chat" | "terminal"; readonly prefix: "chat" | "term" },
  id: string,
): string | undefined {
  const { name, prefix } = kind;
  if (id.startsWith(`${prefix}_`) && ID.test(id.slice(prefix.length + 1))) return undefined;
  return `The input doesn't fit ${tool}: json: cannot unmarshal JSON string into Go id.ID[github.com/interfaces-lab/nyte/server/internal/id.${name}] within "/${field}": ${JSON.stringify(id)} isn't a ${prefix} ID; it should be ${prefix}_ and a lowercase UUID`;
}
