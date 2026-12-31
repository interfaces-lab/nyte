import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { ControlScope } from "@nyte-ai/ui/control-scope";
import { useCopyConfirmation } from "@nyte-ai/ui/use-copy-confirmation";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import { Suspense, createElement, use, useState } from "react";
import type { ComponentType } from "react";

interface ExampleSource {
  code: string;
  html: string;
}

const demos = import.meta.glob<ComponentType>("./examples/*/*.tsx", { import: "Component" });

const sources = import.meta.glob<ExampleSource>("./examples/*/*.tsx", {
  import: "default",
  query: "?example",
});

const loadedDemos = new Map<string, Promise<ComponentType>>();

const failedDemos = new Set<string>();

/** Tries again a demo that failed to load. */
export function loadDemo(name: string): Promise<ComponentType> {
  if (failedDemos.delete(name)) loadedDemos.delete(name);

  return startDemo(name);
}

function startDemo(name: string): Promise<ComponentType> {
  let demo = loadedDemos.get(name);

  if (!demo) {
    const load = demos[`./examples/${name}.tsx`];

    if (!load) throw new Error(`No example at examples/${name}.tsx`);

    const loading = load();
    void loading.then(
      (value) => Object.assign(loading, { status: "fulfilled", value }),
      () => failedDemos.add(name),
    );
    loadedDemos.set(name, loading);
    demo = loading;
  }

  return demo;
}

function loadSource(name: string): Promise<ExampleSource> {
  const load = sources[`./examples/${name}.tsx`];

  if (!load) throw new Error(`No example at examples/${name}.tsx`);

  return load();
}

function Demo({ name }: { name: string }) {
  // WARNING: loadDemo would load a failed demo again on every render, without end while the network is down.
  return createElement(use(startDemo(name)));
}

export function Example({
  name,
  align = "center",
}: {
  name: string;
  align?: "center" | "start" | "stretch";
}) {
  const [source, setSource] = useState<ExampleSource>();
  const [open, setOpen] = useState(false);
  const { status, copy } = useCopyConfirmation();
  const prefetchSource = () => void loadSource(name);

  const toggle = async (next: boolean) => {
    if (next && !source) setSource(await loadSource(name));
    setOpen(next);
  };

  return (
    <figure className="design-example">
      <div
        {...props(text.base, styles.canvas)}
        className="design-example-preview"
        data-align={align}
      >
        <Suspense>
          <Demo name={name} />
        </Suspense>
      </div>
      <Collapsible.Root open={open} onOpenChange={(next) => void toggle(next)} xstyle={styles.code}>
        <div className="design-example-bar">
          <Collapsible.Trigger
            variant="plain"
            xstyle={[text.sm, styles.toggle, focus.ringInset]}
            onPointerEnter={prefetchSource}
            onFocus={prefetchSource}
          >
            <Collapsible.Chevron />
            {open ? "Hide code" : "Show code"}
          </Collapsible.Trigger>
          <ControlScope shape="pill" size="md">
            <Button
              iconOnly
              icon={status === "copied" ? "checkmark" : "copy"}
              aria-label={status === "copied" ? "Copied" : "Copy code"}
              onPointerEnter={prefetchSource}
              onFocus={prefetchSource}
              onClick={() => copy(loadSource(name).then((loaded) => loaded.code))}
            />
          </ControlScope>
        </div>
        <Collapsible.Panel>
          {source ? (
            <pre
              className="design-example-source"
              dangerouslySetInnerHTML={{ __html: source.html }}
            />
          ) : null}
        </Collapsible.Panel>
      </Collapsible.Root>
    </figure>
  );
}

const styles = create({
  canvas: {
    color: role.contentPrimary,
  },
  code: {
    overflow: "hidden",
    borderRadius: `calc(${radius.card} - ${space.s1})`,
    backgroundColor: role.bgBase,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
  },
  toggle: {
    display: "flex",
    flexGrow: 1,
    gap: space.s2,
    alignItems: "center",
    alignSelf: "stretch",
    paddingInlineStart: space.s4,
    paddingInlineEnd: space.s2,
    borderRadius: radius.control,
    color: {
      default: role.contentSecondary,
      ":hover": { [media.hover]: role.contentPrimary },
    },
    cursor: "pointer",
    userSelect: "none",
  },
});
