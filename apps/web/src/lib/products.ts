import { gitConfig, githubUrl } from "./shared";

export interface Product {
  title: string;
  description: string;
  href: string;
  soon?: true;
}

export const products: readonly [Product, ...Product[]] = [
  {
    title: "Core",
    description: "Sessions in SQLite.",
    href: `${githubUrl}/tree/${gitConfig.branch}/server`,
  },
  {
    title: "Terminal",
    description: "The agent in your shell.",
    href: "/docs#terminal",
  },
  {
    title: "Desktop",
    description: "The Mac app.",
    href: "/docs#macos",
  },
  {
    title: "Server",
    description: "JSON and SSE over HTTP.",
    href: "/docs/cli",
  },
  {
    title: "Mobile",
    description: "A companion for a Mac host.",
    href: "/docs",
    soon: true,
  },
];
