import { create, props } from "@stylexjs/stylex";
import type { MouseEvent, ReactElement, ReactNode } from "react";
import type { ChatsPart } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { PreviewCard, PreviewCardContent, PreviewCardTrigger } from "@nyte-ai/ui/preview-card";
import { clipboardPreview, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text as textStyles } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { ImagePlaceholder, ImagePreview } from "../markdown/image-preview.tsx";
import {
  messageParts,
  referenceLabel,
  referenceTitle,
} from "../references/message-references.ts";
import type { ExcerptSource, MessageReference } from "../references/message-references.ts";
import { useTranscriptScope } from "./transcript-context.tsx";

const URL_PATTERN =
  /((https?:\/\/(www\.)?)|(www\.))[-\p{L}\p{N}@:%._+~#=]{1,256}\.[\p{L}\p{N}]{1,6}(?:[-\p{L}\p{N}()@:%_+.~#?&//=]*[\p{L}\p{N}()@_~#?&//=])?/gu;

const URL_SEPARATOR = /[.,;\s]/u;

const EXCERPT_ICONS = {
  diff: "diff",
  terminal: "console",
  browser: "code-brackets",
  chat: "bubble-question",
} as const satisfies Record<ExcerptSource["kind"], IconName>;

const styles = create({
  readOnly: {
    outlineStyle: "none",
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  paragraph: { margin: 0 },
  reference: {
    display: "inline-block",
    maxWidth: "100%",
    verticalAlign: "baseline",
    whiteSpace: "nowrap",
  },
  referenceWrapper: { whiteSpace: "normal" },
  urlPill: {
    color: role.contentSecondary,
    backgroundColor: role.bgMutedTranslucent,
    borderRadius: radius.control,
    paddingInline: space.s1,
    paddingBlock: 0,
    textDecorationLine: "none",
  },
  mentionChip: {
    position: "relative",
    display: "inline-flex",
    flexShrink: 0,
    alignItems: "baseline",
    verticalAlign: "baseline",
    gap: space.s0_5,
    paddingInline: space.s1_5,
    borderRadius: radius.pill,
    backgroundColor: role.fillTertiary,
    color: role.contentSecondary,
    fontSize: "inherit",
    fontWeight: type.weightRegular,
    lineHeight: type.leadingBase,
    whiteSpace: "nowrap",
  },
  mentionChipLabel: {
    display: "inline-flex",
    alignItems: "baseline",
  },
  mentionChipLeading: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    flexShrink: 0,
    width: "1em",
    height: "1em",
    marginInlineEnd: space.s1,
  },
  clipboardPreview: {
    display: "block",
    maxWidth: clipboardPreview.maxWidth,
    maxHeight: clipboardPreview.maxHeight,
    overflowY: "auto",
  },
  clipboardText: {
    overflowWrap: "anywhere",
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    whiteSpace: "pre-wrap",
  },
});

const LINK_CLASS = props(intent.primary, styles.urlPill).className;

function balancedUrl(text: string): string {
  let depth = 0;

  for (const character of text) {
    if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
  }

  let url = text;

  while (depth < 0 && url.endsWith(")")) {
    url = url.slice(0, -1);
    depth += 1;
  }

  return url;
}

function urlRanges(text: string, startsLine: boolean, endsLine: boolean) {
  return [...text.matchAll(URL_PATTERN)].flatMap((match) => {
    const url = balancedUrl(match[0]);
    const start = match.index;
    const end = start + url.length;

    const valid =
      (start > 0 ? URL_SEPARATOR.test(text[start - 1] ?? "") : startsLine) &&
      (end < text.length ? URL_SEPARATOR.test(text[end] ?? "") : endsLine);

    return valid ? [{ start, end, href: url.startsWith("http") ? url : `https://${url}` }] : [];
  });
}

function LinkedText({
  text,
  startsLine,
  endsLine,
}: {
  readonly text: string;
  readonly startsLine: boolean;
  readonly endsLine: boolean;
}): ReactNode {
  const ranges = urlRanges(text, startsLine, endsLine);

  if (ranges.length === 0) return text;

  return ranges.flatMap((range, index) => [
    text.slice(ranges[index - 1]?.end ?? 0, range.start),
    <a key={range.start} href={range.href} className={LINK_CLASS}>
      {text.slice(range.start, range.end)}
    </a>,
    ...(index === ranges.length - 1 ? [text.slice(range.end)] : []),
  ]);
}

function referenceIcon(reference: MessageReference): IconName {
  switch (reference.kind) {
    case "file":
      return reference.file.kind;
    case "skill":
      return "skills";
    case "mention":
      return "more";
    case "clipboard":
      return "copy";
    case "excerpt":
      return EXCERPT_ICONS[reference.source.kind];
  }
}

export function MessageReferenceChip({
  reference,
}: {
  readonly reference: MessageReference;
}): ReactElement {
  const scope = useTranscriptScope();
  const label = referenceLabel(reference);
  const title = referenceTitle(reference);

  const open =
    reference.kind === "file" && scope?.onOpenFile !== undefined
      ? () => scope.onOpenFile?.({ path: reference.file.path, lines: reference.lines })
      : undefined;

  const content = (
    <span {...props(styles.mentionChipLabel)}>
      <span aria-hidden="true" {...props(styles.mentionChipLeading)}>
        {reference.kind === "file" && reference.file.kind === "file" ? (
          <FileTypeIcon path={reference.file.path} />
        ) : (
          <Icon name={referenceIcon(reference)} size="xs" />
        )}
      </span>
      {label}
    </span>
  );

  const chip = (
    <span
      data-composer-chip={reference.kind}
      {...props(reference.kind === "skill" ? intent.warning : intent.primary, styles.mentionChip)}
    >
      {open === undefined ? (
        content
      ) : (
        <Button
          variant="link"
          onClick={(event) => {
            event.stopPropagation();
            open();
          }}
        >
          {content}
        </Button>
      )}
    </span>
  );

  if (reference.kind === "clipboard" || reference.kind === "excerpt") {
    return (
      <PreviewCard>
        <PreviewCardTrigger render={chip} />
        <PreviewCardContent side="top" aria-label={title} xstyle={styles.clipboardPreview}>
          <div {...props(textStyles.xs, styles.clipboardText)}>
            {reference.kind === "clipboard" ? reference.body : reference.text}
          </div>
        </PreviewCardContent>
      </PreviewCard>
    );
  }

  return title === undefined ? (
    chip
  ) : (
    <Tooltip>
      <TooltipTrigger render={chip} />
      <TooltipContent side="top">{title}</TooltipContent>
    </Tooltip>
  );
}

export function UserMessageText({ text }: { readonly text: string }): ReactElement {
  const scope = useTranscriptScope();

  if (text.length > 100_000) return <>Message is too long to display</>;

  const lines = text
    .replaceAll(/\n{3,}/gu, "\n\n")
    .replaceAll(/^\n+|\n+$/gu, "")
    .split(/\r?\n/u)
    .map((line) => messageParts(line, { complete: true }));

  const handleLinkClick = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest("a") : null;

    if (link === null) return;
    event.preventDefault();

    if (scope?.onOpenUrl !== undefined) {
      scope.onOpenUrl(link.href);
    } else {
      void getShellBridge()
        .openExternal(link.href)
        .catch(() => undefined);
    }
  };

  return (
    <div
      contentEditable={false}
      translate="no"
      data-composer-readonly=""
      {...props(styles.readOnly)}
      onClick={handleLinkClick}
    >
      <p {...props(styles.paragraph)}>
        {lines.flatMap((parts, line) => [
          ...(line === 0 ? [] : [<br key={`${String(line)}:break`} />]),
          ...parts.map((part, index) =>
            part.kind === "text" ? (
              <LinkedText
                key={`${String(line)}:${String(index)}`}
                text={part.text}
                startsLine={index === 0}
                endsLine={index === parts.length - 1}
              />
            ) : (
              <span
                key={`${String(line)}:${String(index)}`}
                data-composer-reference={part.reference.kind}
                {...props(styles.reference)}
              >
                <span data-node-view-wrapper="" {...props(styles.referenceWrapper)}>
                  <MessageReferenceChip reference={part.reference} />
                </span>
              </span>
            ),
          ),
        ])}
      </p>
    </div>
  );
}

export interface AttachmentImageItem {
  readonly path: string;
  readonly name: string;
  readonly mime: string;
  readonly src?: string;
}

export function entryImageAttachments(parts: readonly ChatsPart[]): readonly AttachmentImageItem[] {
  return parts.flatMap((part) => {
    if (part.type !== "file" || part.mime?.startsWith("image/") !== true || !part.path) return [];
    const name = part.name ?? part.path.split(/[\\/]/u).at(-1) ?? "image";

    return [
      {
        path: part.path,
        name,
        mime: part.mime,
        ...(part.path.startsWith("data:") ||
        part.path.startsWith("blob:") ||
        part.path.startsWith("http:") ||
        part.path.startsWith("https:") ||
        part.path.startsWith("file:")
          ? { src: part.path }
          : {}),
      },
    ];
  });
}

export function AttachmentImage({
  file,
  compact,
}: {
  readonly file: AttachmentImageItem;
  readonly compact?: boolean;
}): ReactElement {
  if (file.src === undefined) {
    return <ImagePlaceholder name={file.name} failed={false} compact={compact} />;
  }

  return <ImagePreview src={file.src} name={file.name} compact={compact} />;
}
