import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { createElement, Suspense, use, useRef, useState } from "react";
import type { ComponentType } from "react";

interface ExampleSource {
  code: string;
  html: string;
}

const demoLoaders = import.meta.glob<ComponentType>("./examples/*/*.tsx", {
  import: "Component",
});

const sourceLoaders = import.meta.glob<ExampleSource>("./examples/*/*.tsx", {
  import: "default",
  query: "?example",
});

const demoCache = new Map<string, ComponentType>();
const demoPending = new Map<string, Promise<ComponentType>>();
const sourceCache = new Map<string, ExampleSource>();
const sourcePending = new Map<string, Promise<ExampleSource>>();

function loadDemo(path: string): Promise<ComponentType> {
  const cached = demoCache.get(path);
  if (cached) return Promise.resolve(cached);

  const pending = demoPending.get(path);
  if (pending) return pending;

  const loader = demoLoaders[path];
  if (!loader) return Promise.reject(new Error(`No example at ${path}`));

  const promise = loader().then((component) => {
    demoCache.set(path, component);
    return component;
  });

  demoPending.set(path, promise);
  return promise;
}

function loadSource(path: string): Promise<ExampleSource> {
  const cached = sourceCache.get(path);
  if (cached) return Promise.resolve(cached);

  const pending = sourcePending.get(path);
  if (pending) return pending;

  const loader = sourceLoaders[path];
  if (!loader) return Promise.reject(new Error(`No example at ${path}`));

  const promise = loader().then((source) => {
    sourceCache.set(path, source);
    return source;
  });

  sourcePending.set(path, promise);
  return promise;
}

export async function preloadExamplesForSlug(slug: string): Promise<void> {
  const prefix = `./examples/${slug}/`;
  const matching = Object.keys(demoLoaders).filter((path) => path.startsWith(prefix));

  if (matching.length === 0) return;

  await Promise.all(matching.map(loadDemo));
}

function DemoSlot({ path }: { path: string }) {
  const demo = demoCache.get(path) ?? use(loadDemo(path));

  return createElement(demo);
}

function SourceCode({ path }: { path: string }) {
  const source = sourceCache.get(path) ?? use(loadSource(path));

  return (
    <pre className="design-example-source" dangerouslySetInnerHTML={{ __html: source.html }} />
  );
}

/** A demo from `examples/<name>.tsx` above its own source. */
export function Example({
  name,
  align = "center",
}: {
  name: string;
  align?: "center" | "start" | "stretch";
}) {
  const path = `./examples/${name}.tsx`;

  if (!(path in demoLoaders) || !(path in sourceLoaders)) {
    throw new Error(`No example at ${path}`);
  }

  const [open, setOpen] = useState(false);
  const prefetchSource = () => {
    void loadSource(path);
  };

  return (
    <figure className="design-example">
      <div {...props(styles.canvas)} className="design-example-preview" data-align={align}>
        <Suspense fallback={null}>
          <DemoSlot path={path} />
        </Suspense>
      </div>
      <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={styles.code}>
        <div className="design-example-bar">
          <Collapsible.Trigger
            variant="plain"
            xstyle={[styles.toggle, focus.ringInset]}
            onPointerEnter={prefetchSource}
            onFocus={prefetchSource}
          >
            <Collapsible.Chevron />
            {open ? "Hide code" : "Show code"}
          </Collapsible.Trigger>
          <CopyButton path={path} onIntent={prefetchSource} />
        </div>
        <Collapsible.Panel>
          {open ? (
            <Suspense fallback={null}>
              <SourceCode path={path} />
            </Suspense>
          ) : null}
        </Collapsible.Panel>
      </Collapsible.Root>
    </figure>
  );
}

function CopyButton({ path, onIntent }: { path: string; onIntent: () => void }) {
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(reset.current));

  const copy = async () => {
    clearTimeout(reset.current);
    const source = sourceCache.get(path) ?? (await loadSource(path));
    await navigator.clipboard.writeText(source.code);
    setCopied(true);
    reset.current = setTimeout(() => setCopied(false), 1300);
  };

  return (
    <Button
      iconOnly
      pill
      icon={copied ? "checkmark" : "copy"}
      aria-label={copied ? "Copied" : "Copy code"}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onClick={() => void copy()}
    />
  );
}

const styles = create({
  canvas: {
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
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
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    cursor: "pointer",
    userSelect: "none",
  },
});
