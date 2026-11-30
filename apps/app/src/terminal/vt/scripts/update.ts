import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

import { verifySignature } from "./signature.ts";

const api = "https://api.github.com/repos/ghostty-org/ghostty";

const root = new URL("../", import.meta.url);

const pin = new URL("../../../../../../ghostty-vt.json", import.meta.url);

const tag = process.argv[2] ?? (await newestTag());

const version = /^vt-(\d+\.\d+\.\d+)$/u.exec(tag)?.[1];

if (version === undefined) throw new Error(`${tag} is not a vt-X.Y.Z tag`);

const release = `https://release.files.ghostty.org/libghostty-vt/${version}`;

const commit = await resolveTag(tag);

const sums = await signed("SHA256SUMS");

const listed: ReadonlyMap<string, string> = new Map(
  new TextDecoder()
    .decode(sums.bytes)
    .split("\n")
    .flatMap((line) => {
      const [sha256, name] = line.trim().split(/\s+/u);

      return sha256 !== undefined && name !== undefined ? [[name, sha256] as const] : [];
    }),
);

const wasm = await listedArtifact(`ghostty-vt-${version}.wasm`);

const source = await listedArtifact(`libghostty-vt-${version}.tar.gz`);

const deps = await listedArtifact(`libghostty-vt-${version}-deps.tar.gz`);

await writeFile(new URL("ghostty-vt.wasm", root), wasm.bytes);

await writeFile(new URL("ghostty-vt.wasm.minisig", root), wasm.minisig);

await writeFile(
  pin,
  `${JSON.stringify(
    {
      tag,
      commit,
      wasmSha256: wasm.sha256,
      sourceSha256: source.sha256,
      depsSha256: deps.sha256,
    },
    null,
    2,
  )}\n`,
);

console.log(`pinned libghostty-vt ${tag} (${commit})`);

async function signed(name: string) {
  const bytes = new Uint8Array(await (await download(`${release}/${name}`)).arrayBuffer());
  const minisig = await (await download(`${release}/${name}.minisig`)).text();
  const trustedComment = verifySignature(bytes, minisig);

  if (!trustedComment.split("\t").includes(`file:${name}`)) {
    throw new Error(`signature is not for ${name}: ${trustedComment}`);
  }

  return { bytes, minisig, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function listedArtifact(name: string) {
  const artifact = await signed(name);

  if (listed.get(name) !== artifact.sha256) {
    throw new Error(`${name} has sha256 ${artifact.sha256}, which SHA256SUMS doesn't list`);
  }

  return artifact;
}

async function newestTag() {
  const refs = await json(`${api}/git/matching-refs/tags/vt-`);
  const tags = (Array.isArray(refs) ? refs : []).flatMap((ref: unknown) => {
    const name =
      ref instanceof Object && "ref" in ref && typeof ref.ref === "string"
        ? ref.ref.replace(/^refs\/tags\//u, "")
        : "";
    const parts = /^vt-(\d+)\.(\d+)\.(\d+)$/u.exec(name)?.slice(1).map(Number);

    return parts === undefined ? [] : [{ name, parts }];
  });

  const newest = tags.toSorted((a, b) => compareVersions(b.parts, a.parts))[0];

  if (newest === undefined) throw new Error("Ghostty has no vt-X.Y.Z tags");

  return newest.name;
}

function compareVersions(a: readonly number[], b: readonly number[]) {
  return (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0) || (a[2] ?? 0) - (b[2] ?? 0);
}

async function resolveTag(name: string) {
  const target = readObject(await json(`${api}/git/ref/tags/${name}`), name);

  if (target.type === "commit") return target.sha;
  if (target.type !== "tag") throw new Error(`${name} points at a ${target.type}`);

  const commit = readObject(await json(`${api}/git/tags/${target.sha}`), `${name} tag object`);

  if (commit.type !== "commit") throw new Error(`${name} tags a ${commit.type}`);

  return commit.sha;
}

function readObject(body: unknown, what: string) {
  const object = body instanceof Object && "object" in body ? body.object : undefined;

  if (
    !(object instanceof Object) ||
    !("sha" in object && typeof object.sha === "string" && /^[0-9a-f]{40}$/u.test(object.sha)) ||
    !("type" in object && typeof object.type === "string")
  ) {
    throw new Error(`GitHub's answer for ${what} has no object`);
  }

  return { sha: object.sha, type: object.type };
}

async function json(url: string): Promise<unknown> {
  return (await download(url, { accept: "application/vnd.github+json" })).json();
}

async function download(url: string, headers: Record<string, string> = {}) {
  const response = await fetch(url, { headers });

  if (!response.ok) throw new Error(`${url} answered ${response.status}`);

  return response;
}
