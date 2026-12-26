import { inspectElement, pageTokens } from "./inspect.ts";

const PAGE = `
:root { --shadow: rgb(1 2 3 / 0.1); --ink: #010203; }
@layer theme { :root, :host { --layered: #123456; } }
@media screen { @supports (color: red) { :root { --nested: #654321; } } }
@media print { :root { --printed: #a1b2c3; } }
`;

export async function run(): Promise<string> {
  const root = document.documentElement;
  const style = document.head.appendChild(document.createElement("style"));
  const words = document.body.appendChild(document.createElement("p"));

  style.textContent = PAGE;
  words.textContent = "words";
  const tokens = pageTokens(root);
  const inkToken = (color: string) => {
    words.style.color = color;

    return inspectElement(words, root, tokens).inkToken;
  };

  return Promise.resolve(
    JSON.stringify({
      ink: inkToken("#010203"),
      shadow: inkToken("rgb(1 2 3 / 0.1)")?.name,
      layered: inkToken("#123456"),
      nested: inkToken("#654321"),
      printed: tokens.some((token) => token.name === "--printed"),
    }),
  );
}
