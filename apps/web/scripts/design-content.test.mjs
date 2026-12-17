import { deepEqual } from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const design = join(web, "content/design");
const examples = join(web, "src/components/components/examples");
const uiManifest = join(web, "../../packages/ui/package.json");

const COMPONENT_FOLDERS = ["components", "editor"];

const PAGE_FOR_SUBPATH = {
  "./alert-dialog": "components/dialog",
  "./toggle-group": "components/toggle",
  "./editor/diagnostic": "editor/diagnostic-icon",
  "./editor/popup": "editor/editor-popup",
  "./worker-pool": null,
};

const BODY_LINE =
  /^(?:#{2,3} \S.*|<Example name="[^"]+"(?: align="(?:center|start|stretch)")? \/>|\|.*\||`.*)$/;

const readText = (path) => readFileSync(path, "utf8");

const mdxPages = (folder) =>
  readdirSync(join(design, folder))
    .filter((name) => name.endsWith(".mdx"))
    .map((name) => name.slice(0, -".mdx".length));

const designFolders = () =>
  readdirSync(design).filter((name) => statSync(join(design, name)).isDirectory());

const splitPage = (text) => {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);

  return { frontmatter: match?.[1] ?? "", body: match?.[2] ?? text };
};

const registeredNames = () => {
  const registries = [
    join(web, "src/components/mdx.tsx"),
    join(web, "src/components/components/mdx.tsx"),
    join(web, "src/components/design/mdx.tsx"),
    join(web, "src/components/field-trips/mdx.tsx"),
  ];
  const names = new Set();

  for (const registry of registries) {
    for (const [, entries] of readText(registry).matchAll(
      /export const \w*[mM]dxComponents = \{([^}]*)\}/g,
    )) {
      for (const entry of (entries ?? "").split(",")) {
        const name = /^\s*(?:\.\.\.)?(\w+)/.exec(entry)?.[1];

        if (name !== undefined) names.add(name);
      }
    }
  }

  return names;
};

await test("every design page is registered in its folder's meta.json, and every entry has a page", () => {
  const problems = [];

  for (const folder of designFolders()) {
    const manifest = join(design, folder, "meta.json");

    if (!existsSync(manifest)) {
      problems.push(`content/design/${folder}/ has no meta.json; add one listing its pages.`);
      continue;
    }

    const listed = JSON.parse(readText(manifest)).pages ?? [];
    const pages = mdxPages(folder);

    for (const page of pages) {
      if (!listed.includes(page)) {
        problems.push(`content/design/${folder}/${page}.mdx is missing from ${folder}/meta.json.`);
      }
    }
    for (const entry of listed) {
      if (!pages.includes(entry)) {
        problems.push(`${folder}/meta.json lists "${entry}", which has no ${entry}.mdx.`);
      }
    }
  }

  deepEqual(problems, []);
});

await test("every component subpath of @nyte-ai/ui has a page", () => {
  const exportsMap = JSON.parse(readText(uiManifest)).exports;
  const problems = [];

  for (const [subpath, target] of Object.entries(exportsMap)) {
    const source = typeof target === "object" && target !== null ? target["nyte-source"] : null;

    if (typeof source !== "string" || !source.endsWith(".tsx")) continue;

    const page =
      subpath in PAGE_FOR_SUBPATH
        ? PAGE_FOR_SUBPATH[subpath]
        : subpath.startsWith("./editor/")
          ? subpath.slice(2)
          : `components/${subpath.slice(2)}`;

    if (page !== null && !existsSync(join(design, `${page}.mdx`))) {
      problems.push(
        `@nyte-ai/ui${subpath.slice(1)} has no page. Add content/design/${page}.mdx and register it in meta.json, or map it in PAGE_FOR_SUBPATH in this test.`,
      );
    }
  }

  deepEqual(problems, []);
});

await test("component pages hold frontmatter, examples and prop tables only", () => {
  const problems = [];

  for (const folder of COMPONENT_FOLDERS) {
    for (const page of mdxPages(folder)) {
      const where = `content/design/${folder}/${page}.mdx`;
      const { frontmatter, body } = splitPage(readText(join(design, folder, `${page}.mdx`)));

      for (const field of ["title", "description"]) {
        if (!new RegExp(`^${field}: \\S`, "m").test(frontmatter)) {
          problems.push(`${where} needs a "${field}" in its frontmatter.`);
        }
      }

      for (const line of body.split("\n")) {
        if (line.trim() === "") continue;

        if (!BODY_LINE.test(line)) {
          problems.push(
            `${where}: "${line}" is body prose. A component page is ## headings over <Example name="${page}/<example>" />, and a ## Props section of tables.`,
          );
        }
      }

      for (const [, name] of body.matchAll(/<Example name="([^"]+)"/g)) {
        if (!name?.startsWith(`${page}/`)) {
          problems.push(`${where} shows "${name}"; its examples live under examples/${page}/.`);
        } else if (!existsSync(join(examples, `${name}.tsx`))) {
          problems.push(
            `${where} shows "${name}", but src/components/components/examples/${name}.tsx doesn't exist.`,
          );
        }
      }
    }
  }

  deepEqual(problems, []);
});

await test("design pages use only registered or imported MDX components", () => {
  const registered = registeredNames();
  const problems = [];

  for (const folder of designFolders()) {
    for (const page of mdxPages(folder)) {
      const text = readText(join(design, folder, `${page}.mdx`));
      const imported = new Set(
        [...text.matchAll(/^import\s+(?:type\s+)?\{([^}]*)\}/gm)].flatMap(([, names]) =>
          (names ?? "").split(",").map(
            (name) =>
              name
                .trim()
                .split(/\s+as\s+/)
                .at(-1) ?? "",
          ),
        ),
      );

      for (const [, tag] of text.matchAll(/<([A-Z]\w*)/g)) {
        if (tag !== undefined && !registered.has(tag) && !imported.has(tag)) {
          problems.push(
            `content/design/${folder}/${page}.mdx uses <${tag}>, which no MDX registry in src/components holds. Register it in src/components/mdx.tsx or import it in the page.`,
          );
        }
      }
    }
  }

  deepEqual(problems, []);
});
