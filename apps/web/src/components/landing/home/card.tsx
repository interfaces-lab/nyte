import type { ReactElement, ReactNode } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";

/**
 * The column every card section sits in, the hero's row included: the page inset around the cards
 * and the one gap between them. The gap is the plate's inset, so the cards line up with the footer.
 * Sections put a {@linkcode Card} or a {@linkcode CardRow} in it and add no margins of their own.
 */
export function CardStack({ children }: { readonly children: ReactNode }): ReactElement {
  return <div className="flex flex-col gap-card-gap p-card-gap">{children}</div>;
}

/**
 * How tall a card is. `screen` fills the viewport less the gaps above and below it, capped for
 * tall screens and floored for short ones, from `split:` up; below that it is as tall as its
 * content. `content` is always as tall as its content.
 */
export type CardHeight = "screen" | "content";

/**
 * The card's ground. `paper` is the page's ink at 4% over its background and follows the theme.
 * `ink` is near black in both themes and sets `color-scheme: dark` inside, so every token in it
 * resolves dark. The `dark:` variant keys off the page's theme, not the card's, so don't use it
 * inside an ink card. `desk` is a Mac's desktop in Nyte's blue, for a device to sit on; what sits
 * on it keeps the page's scheme.
 */
export type CardTone = "paper" | "ink" | "desk";

/** The props of {@linkcode Card}. */
export interface CardProps {
  readonly height?: CardHeight;
  readonly tone?: CardTone;
  /** An anchor for the page's links, such as `"agents"`. */
  readonly id?: string;
  /** Layout only: how the card arranges its copy and media, such as `"justify-between"` or a grid. */
  readonly className?: string;
  readonly children: ReactNode;
}

const TONES: Readonly<Record<CardTone, string>> = {
  paper: "bg-card-paper text-foreground",
  ink: "bg-card-ink text-foreground scheme-dark",
  desk: "desk-wallpaper text-foreground",
};

const HEIGHTS: Readonly<Record<CardHeight, string>> = {
  screen: "split:min-h-card-screen",
  content: "",
};

/**
 * A rounded panel on the page background, the unit every section of the page is built from.
 * It is a flex column that clips what it holds, so a film or still can run to its edges while
 * {@linkcode CardCopy} sets its copy in from them.
 *
 * @example
 * <Card height="screen" tone="ink">
 *   <CardCopy title="Every chat, at a glance." muted="Group them by status." />
 *   <div className="relative min-h-96 flex-1">
 *     <Film board="agents-at-work" alt="Nyte's sidebar, chats moving from Working to Done." />
 *   </div>
 * </Card>
 */
export function Card({
  height = "content",
  tone = "paper",
  id,
  className,
  children,
}: CardProps): ReactElement {
  return (
    <section
      id={id}
      className={`relative isolate flex min-w-0 scroll-mt-24 flex-col overflow-clip rounded-card ${TONES[tone]} ${HEIGHTS[height]} ${className ?? ""}`}
    >
      {children}
    </section>
  );
}

/** How many cards share a row on wide screens. */
export type CardColumns = 2 | 3;

const COLUMNS: Readonly<Record<CardColumns, string>> = {
  2: "split:grid-cols-2",
  3: "lg:grid-cols-3",
};

/**
 * Two or three {@linkcode Card}s side by side, with the stack's gap between them. A row of two
 * splits from `split:` (56rem), a row of three from `lg:` (64rem); narrower, the cards stack.
 * Cards in a row stretch to the tallest one.
 *
 * @example
 * <CardRow columns={2}>
 *   <Card height="screen">…</Card>
 *   <Card height="screen">…</Card>
 * </CardRow>
 */
export function CardRow({
  columns,
  id,
  children,
}: {
  readonly columns: CardColumns;
  /** An anchor for the page's links. */
  readonly id?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div id={id} className={`grid scroll-mt-24 grid-cols-1 gap-card-gap ${COLUMNS[columns]}`}>
      {children}
    </div>
  );
}

/** One part in a {@linkcode CardCopy}'s list: an icon, a short heading and a sentence or two. */
export interface CardPart {
  /** An icon by name, or a drawn icon of its own, such as an animated SVG. */
  readonly icon: IconName | ReactElement;
  readonly heading: string;
  readonly text: ReactNode;
}

/** A link under a {@linkcode CardCopy}, to the docs or a page. */
export interface CardLink {
  readonly label: string;
  readonly href: string;
}

/** The size of a {@linkcode CardCopy}'s title: `card` (`text-card`) or `section` (`text-section`). */
export type CardCopySize = "card" | "section";

/** The props of {@linkcode CardCopy}. */
export interface CardCopyProps {
  /** The first sentence, in the foreground colour. It is the heading. */
  readonly title: ReactNode;
  /** A second sentence that runs on after the title in the muted colour, as Rex's cards do. */
  readonly muted?: ReactNode;
  /** A paragraph under the title, in the body size. */
  readonly line?: ReactNode;
  readonly parts?: readonly CardPart[];
  readonly links?: readonly CardLink[];
  readonly size?: CardCopySize;
  /** The heading's level: `h2` for a section's card, `h3` under a heading of its own. */
  readonly level?: "h2" | "h3";
  /** Layout only: where the copy sits in its card, such as `"mt-auto"`. */
  readonly className?: string;
  /** A control under the copy, inside its inset, such as a picker. */
  readonly children?: ReactNode;
}

const TITLES: Readonly<Record<CardCopySize, string>> = {
  card: "max-w-[30ch] text-card",
  section: "max-w-[24ch] text-section",
};

/**
 * A card's copy, set in from the card's edges by the card inset: a title whose bold first sentence
 * runs on into a muted second, then an optional line, a list of parts, and links.
 *
 * @example
 * <CardCopy
 *   size="section"
 *   title="Make any machine feel like localhost."
 *   muted="Your agents run on one computer, and every app you open talks to it."
 *   parts={[{ icon: "server", heading: "Server", text: "Runs the agents and keeps every chat." }]}
 *   links={[{ label: "Remote access", href: "/docs/remote-access" }]}
 * />
 */
export function CardCopy({
  title,
  muted,
  line,
  parts,
  links,
  size = "card",
  level = "h2",
  className,
  children,
}: CardCopyProps): ReactElement {
  const Heading = level;

  return (
    <div className={`p-card-inset ${className ?? ""}`}>
      <div className={`font-display font-medium text-pretty ${TITLES[size]}`}>
        <Heading className="inline">{title}</Heading>
        {muted !== undefined && (
          <>
            {" "}
            <span className="text-muted-foreground">{muted}</span>
          </>
        )}
      </div>

      {line !== undefined && (
        <p className="mt-4 max-w-[34rem] text-intro/7 text-muted-foreground">{line}</p>
      )}

      {parts !== undefined && parts.length > 0 && (
        <ul className="mt-10 grid max-w-[40rem] gap-x-8 gap-y-6 sm:grid-cols-2">
          {parts.map((part) => (
            <li key={part.heading}>
              <span className="text-muted-foreground">
                {typeof part.icon === "string" ? <Icon name={part.icon} size="lg" /> : part.icon}
              </span>
              <h3 className="mt-3 text-body font-medium">{part.heading}</h3>
              <p className="mt-1 text-fine/5 text-muted-foreground">{part.text}</p>
            </li>
          ))}
        </ul>
      )}

      {links !== undefined && links.length > 0 && (
        <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
          {links.map((link) => (
            <li key={link.href}>
              <HrefLink
                href={link.href}
                className="inline-flex items-center gap-1 rounded-sm text-fine font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {link.label}
                <Icon name="arrow-right" size="sm" />
              </HrefLink>
            </li>
          ))}
        </ul>
      )}

      {children}
    </div>
  );
}
