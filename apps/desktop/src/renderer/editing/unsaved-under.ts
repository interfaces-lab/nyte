import type { Connection } from "@nyte-ai/sdk/connect";

/** The files at or under `paths` of a folder that have unsaved text, relative to the folder. */
export async function unsavedUnder(
  connection: Pick<Connection, "call">,
  folder: string,
  paths: readonly string[],
): Promise<readonly string[]> {
  const root = `${folder.replace(/\/+$/u, "")}/`;
  const { documents = [] } = await connection.call("server.work", {}, { waits: false });
  const under = paths.map((path) => path.replace(/\/+$/u, ""));

  return documents.flatMap(({ path }) => {
    const inside = path.startsWith(root) ? path.slice(root.length) : undefined;

    return inside !== undefined &&
      under.some((held) => inside === held || inside.startsWith(`${held}/`))
      ? [inside]
      : [];
  });
}
