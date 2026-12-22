import type { ReactElement, ReactNode } from "react";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";

export function CardStack({ children }: { readonly children: ReactNode }): ReactElement {
  return <div className="flex flex-col gap-card-gap p-card-gap">{children}</div>;
}

export type CardHeight = "screen" | "content";

export type CardTone = "paper" | "ink" | "desk";

export interface CardProps {
  readonly height?: CardHeight;
  readonly tone?: CardTone;
  readonly id?: string;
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

export type CardColumns = 2 | 3;

const COLUMNS: Readonly<Record<CardColumns, string>> = {
  2: "split:grid-cols-2",
  3: "lg:grid-cols-3",
};

export function CardRow({
  columns,
  id,
  children,
}: {
  readonly columns: CardColumns;
  readonly id?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div id={id} className={`grid scroll-mt-24 grid-cols-1 gap-card-gap ${COLUMNS[columns]}`}>
      {children}
    </div>
  );
}

export interface CardPart {
  readonly icon: IconName | ReactElement;
  readonly heading: string;
  readonly text: ReactNode;
}

export interface CardLink {
  readonly label: string;
  readonly href: string;
}

export type CardCopySize = "card" | "section";

export interface CardCopyProps {
  readonly title: ReactNode;
  readonly muted?: ReactNode;
  readonly line?: ReactNode;
  readonly parts?: readonly CardPart[];
  readonly links?: readonly CardLink[];
  readonly size?: CardCopySize;
  readonly level?: "h2" | "h3";
  readonly className?: string;
  readonly children?: ReactNode;
}

const TITLES: Readonly<Record<CardCopySize, string>> = {
  card: "max-w-[30ch] text-card",
  section: "max-w-[24ch] text-section",
};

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
