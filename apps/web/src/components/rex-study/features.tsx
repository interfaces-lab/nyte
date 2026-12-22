import type { ReactNode } from "react";

interface Feature {
  readonly label: string;
  readonly desc: string;
  readonly icon: ReactNode;
}

const FEATURES: readonly Feature[] = [
  {
    label: "Open source",
    desc: "MIT licensed, and every line of it is on GitHub.",
    icon: (
      <>
        <path d="M18.5 17.5L7.5 28L18.5 38.5"></path>
        <path d="M37.5 17.5L48.5 28L37.5 38.5"></path>
        <path d="M31.5 11.5L24.5 44.5"></path>
      </>
    ),
  },
  {
    label: "Any model",
    desc: "Nyte's own agent, on any provider you sign in to.",
    icon: (
      <>
        <rect x="14.5" y="14.5" width="27" height="27" rx="5"></rect>
        <rect x="21.5" y="21.5" width="13" height="13" rx="2.5"></rect>
        <path d="M21.5 14.5V8.5M28 14.5V8.5M34.5 14.5V8.5M21.5 47.5V41.5M28 47.5V41.5M34.5 47.5V41.5M14.5 21.5H8.5M14.5 28H8.5M14.5 34.5H8.5M47.5 21.5H41.5M47.5 28H41.5M47.5 34.5H41.5"></path>
      </>
    ),
  },
  {
    label: "Subagents",
    desc: "Agents split the work between them.",
    icon: (
      <>
        <circle cx="16" cy="11.5" r="4.5"></circle>
        <circle cx="16" cy="44.5" r="4.5"></circle>
        <circle cx="40" cy="22.5" r="4.5"></circle>
        <path d="M16 16V40"></path>
        <path d="M40 27C40 34.5 33.5 36 27 36C21 36 16 37.5 16 40"></path>
      </>
    ),
  },
  {
    label: "A browser",
    desc: "Pages your agents can click and type in.",
    icon: (
      <>
        <path d="M5.5 18.5H50.5"></path>
        <path d="M9 10.5H47C48.933 10.5 50.5 12.067 50.5 14V42C50.5 43.933 48.933 45.5 47 45.5H9C7.067 45.5 5.5 43.933 5.5 42V14C5.5 12.067 7.067 10.5 9 10.5Z"></path>
        <circle cx="28" cy="32" r="8.5"></circle>
        <path d="M19.5 32H36.5M28 23.5C30.5 26 31.5 29 31.5 32C31.5 35 30.5 38 28 40.5C25.5 38 24.5 35 24.5 32C24.5 29 25.5 26 28 23.5Z"></path>
      </>
    ),
  },
  {
    label: "Editor and terminals",
    desc: "An editor and terminals for each chat.",
    icon: (
      <>
        <rect x="5.5" y="10.5" width="45" height="35" rx="3.5"></rect>
        <path d="M14.5 22L21.5 28L14.5 34"></path>
        <path d="M26.5 34.5H38.5"></path>
      </>
    ),
  },
  {
    label: "Review and commit",
    desc: "Commit, push and open a pull request.",
    icon: (
      <>
        <path d="M14 7.5H34L43.5 17V45C43.5 46.933 41.933 48.5 40 48.5H14C12.067 48.5 10.5 46.933 10.5 45V11C10.5 9.067 12.067 7.5 14 7.5Z"></path>
        <path d="M33.5 7.5V17.5H43.5"></path>
        <path d="M27 21V31M22 26H32"></path>
        <path d="M22 38.5H32"></path>
      </>
    ),
  },
  {
    label: "On your phone",
    desc: "Answer your agents from your iPhone.",
    icon: (
      <>
        <rect x="16.5" y="5.5" width="23" height="45" rx="5.5"></rect>
        <path d="M25 10.5H31"></path>
        <path d="M24.5 45.5H31.5"></path>
        <circle cx="45.5" cy="12" r="4.5"></circle>
      </>
    ),
  },
  {
    label: "Themes",
    desc: "Built in, or from VS Code and iTerm2.",
    icon: (
      <>
        <circle cx="28" cy="28" r="20.5"></circle>
        <path d="M28 7.5V48.5"></path>
        <path d="M28 14.5H43.4M28 21.5H47.4M28 28H48.5M28 34.5H47.4M28 41.5H43.4"></path>
      </>
    ),
  },
];

/** The grid of eight features. */
export function Features() {
  return (
    <section className="features-card rs" aria-label="Features">
      <ul className="feature-grid rs">
        {FEATURES.map((feature) => (
          <li key={feature.label} className="rs">
            <svg className="feature-icon rs" viewBox="0 0 56 56" aria-hidden="true">
              {feature.icon}
            </svg>{" "}
            <span className="label rs">{feature.label}</span>{" "}
            <span className="desc rs">{feature.desc}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
