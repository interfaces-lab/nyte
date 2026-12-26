import { deepEqual } from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const design = join(web, "content/design");
const examples = join(web, "src/components/components/examples");
const ui = join(web, "../../packages/ui");

const BODY_LINE = /^(?:## \S.*|<Example name="[^"]+"(?: align="(?:center|start|stretch)")? \/>)$/;

const readText = (path) => readFileSync(path, "utf8");

const mdxPages = (folder) =>
  readdirSync(join(design, folder))
    .filter((name) => name.endsWith(".mdx"))
    .map((name) => name.slice(0, -".mdx".length));

const designFolders = () =>
  readdirSync(design).filter((name) => statSync(join(design, name)).isDirectory());

const registeredNames = () => {
  const registries = [
    join(web, "src/components/mdx.tsx"),
    join(web, "src/components/design-site/mdx.tsx"),
  ];
  const names = new Set();

  for (const registry of registries) {
    for (const [, entries] of readText(registry).matchAll(
      /export const \w*[mM]dxComponents = \{([^}]*)\}/g,
    )) {
      for (const entry of entries.split(",")) {
        const name = /^\s*(?:\.\.\.)?(\w+)/.exec(entry)?.[1];

        if (name) names.add(name);
      }
    }
  }

  return names;
};

await test("every design page is registered in its folder's meta.json, and every entry has a page", () => {
  const problems = [];

  for (const folder of designFolders()) {
    const listed = JSON.parse(readText(join(design, folder, "meta.json"))).pages;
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

await test("every component entry of @nyte-ai/ui has a doc file, and every public one a page", async () => {
  const exportsMap = JSON.parse(readText(join(ui, "package.json"))).exports;
  const shown = new Set();
  const problems = [];

  for (const [subpath, target] of Object.entries(exportsMap)) {
    const source = target["nyte-source"];

    if (!source?.endsWith(".tsx")) continue;

    const docFile = source.replace(/\.tsx$/, ".doc.ts");

    if (!existsSync(join(ui, docFile))) {
      problems.push(
        `@nyte-ai/ui${subpath.slice(1)} has no doc file. Add packages/ui/${docFile.slice(2)}, typed as ComponentDoc<typeof import("./${basename(source)}")>.`,
      );
      continue;
    }

    const { doc } = await import(join(ui, docFile));

    if (doc.status === "internal") continue;

    const page = doc.page ?? basename(source, ".tsx");

    shown.add(page);
    if (!existsSync(join(design, "components", `${page}.mdx`))) {
      problems.push(
        `@nyte-ai/ui${subpath.slice(1)} is public but has no page. Add content/design/components/${page}.mdx and register it in meta.json, or set its doc's page.`,
      );
    }
  }

  for (const page of mdxPages("components")) {
    if (!shown.has(page)) {
      problems.push(
        `content/design/components/${page}.mdx shows no public doc. Name it in a doc's page, or delete the page if its entry is internal.`,
      );
    }
  }

  deepEqual(problems, []);
});

await test("component pages hold frontmatter and examples only", () => {
  const problems = [];

  for (const page of mdxPages("components")) {
    const where = `content/design/components/${page}.mdx`;
    const [, frontmatter, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(
      readText(join(design, "components", `${page}.mdx`)),
    );

    for (const field of ["title", "description"]) {
      if (!new RegExp(`^${field}: \\S`, "m").test(frontmatter)) {
        problems.push(`${where} needs a "${field}" in its frontmatter.`);
      }
    }

    for (const line of body.split("\n")) {
      if (line.trim() === "") continue;

      if (!BODY_LINE.test(line)) {
        problems.push(
          `${where}: "${line}" is body prose. A component page is ## headings over <Example name="${page}/<example>" />. Its usage and props come from the entry's doc file in packages/ui.`,
        );
      }
    }

    for (const [, name] of body.matchAll(/<Example name="([^"]+)"/g)) {
      if (!name.startsWith(`${page}/`)) {
        problems.push(`${where} shows "${name}"; its examples live under examples/${page}/.`);
      } else if (!existsSync(join(examples, `${name}.tsx`))) {
        problems.push(
          `${where} shows "${name}", but src/components/components/examples/${name}.tsx doesn't exist.`,
        );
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
          names.split(",").map((name) =>
            name
              .trim()
              .split(/\s+as\s+/)
              .at(-1),
          ),
        ),
      );

      for (const [, tag] of text.matchAll(/<([A-Z]\w*)/g)) {
        if (!registered.has(tag) && !imported.has(tag)) {
          problems.push(
            `content/design/${folder}/${page}.mdx uses <${tag}>, which no MDX registry in src/components holds. Register it in src/components/mdx.tsx or import it in the page.`,
          );
        }
      }
    }
  }

  deepEqual(problems, []);
});

const pageExamples = (page) => {
  const folder = join(examples, page);

  return existsSync(folder)
    ? readdirSync(folder).map((name) => ({ name, text: readText(join(folder, name)) }))
    : [];
};

await test("a component page that draws file type icons holds one sprite for them", () => {
  const problems = [];

  for (const page of mdxPages("components")) {
    const drawn = pageExamples(page);

    if (!drawn.some(({ text }) => /<FileTypeIcon |citeFile=/.test(text))) continue;

    const sprites = drawn.flatMap(({ text }) => text.match(/<FileTypeIconSprite /g) ?? []).length;

    if (sprites !== 1) {
      problems.push(
        `examples/${page} renders ${sprites} <FileTypeIconSprite />. Render it in one example; the icons are blank without it.`,
      );
    }
  }

  deepEqual(problems, []);
});

await test("examples show toasts through the design layout's one provider", () => {
  deepEqual(
    mdxPages("components").flatMap((page) =>
      pageExamples(page).flatMap(({ name, text }) =>
        /<Toast(?:Provider|Stack)\b/.test(text)
          ? [
              `examples/${page}/${name} mounts its own toasts. Drop them: a toast dismissed in one provider stays open in the others.`,
            ]
          : [],
      ),
    ),
    [],
  );
});
