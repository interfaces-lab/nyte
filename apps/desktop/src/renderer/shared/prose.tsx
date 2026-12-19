import "@nyte-ai/ui/words/styles.css";
import { Markdown } from "@nyte-ai/ui/markdown";
import type { MarkdownFile, MarkdownFileTarget } from "@nyte-ai/ui/markdown";
import { createContext, use } from "react";
import type { ReactElement, ReactNode } from "react";
import type { MentionFile } from "../feeds/use-folder-files.ts";
import { fileFromUrl, referenceTitle } from "../composer/message-references.ts";
import type { MessageReference } from "../composer/message-references.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { inlineCodeReference } from "../markdown/code-citations.ts";

const NO_FILES: readonly MentionFile[] = [];

/** The file or folder a citation in {@linkcode Prose} opens, with its lines when it names them. */
export type ProseFileTarget = MarkdownFileTarget;

export interface ProseProps {
  readonly markdown: string;
  /** Marks Markdown that is still arriving. */
  readonly streaming?: boolean;
  /** The folder's files, so the relative paths that links and code spans name show as citations. */
  readonly files?: readonly MentionFile[];
  /** Opens a cited file or folder. */
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  /** Opens an `http` or `https` link. Outside the app by default. */
  readonly onOpenUrl?: (url: string) => void;
}

/** Draws an `agent:` link in Markdown from the cited session and the link's text. */
export type AgentCitation = (citation: {
  readonly session: string;
  readonly label: string;
}) => ReactNode;

/** The renderer for `agent:` links. Without a provider a citation shows its plain text. */
export const AgentCitationContext = createContext<AgentCitation>(({ label }) => label);

function linkReference(href: string, files: readonly MentionFile[]): MessageReference | undefined {
  if (/^[a-z][a-z\d+-]*:/iu.test(href) && !href.startsWith("file:")) return undefined;

  if (href.startsWith("file:")) {
    const file = fileFromUrl(href);

    return file === undefined ? undefined : { kind: "file", file };
  }

  if (href.startsWith("/")) {
    const url = new URL("file:///");
    url.pathname = href.replace(/[#:].*$/u, "");
    const file = fileFromUrl(url.href);

    return file === undefined ? undefined : { kind: "file", file };
  }

  return inlineCodeReference(safeDecode(href), files);
}

function safeDecode(text: string): string {
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

function citation(reference: MessageReference | undefined): MarkdownFile | undefined {
  if (reference?.kind !== "file") return undefined;

  return {
    kind: reference.file.kind,
    path: reference.file.path,
    lines: reference.lines,
    title: referenceTitle(reference) ?? "",
  };
}

function openExternally(url: string): void {
  void getShellBridge()
    .openExternal(url)
    .catch(() => undefined);
}

/** Markdown in a chat, with the folder's paths cited and `agent:` links drawn by the provider. */
export function Prose({
  markdown,
  streaming = false,
  files = NO_FILES,
  onOpenFile,
  onOpenUrl = openExternally,
}: ProseProps): ReactElement {
  const cite = use(AgentCitationContext);

  return (
    <Markdown
      streaming={streaming}
      citeFile={(target, from) =>
        citation(
          from === "link" ? linkReference(target, files) : inlineCodeReference(target, files),
        )
      }
      onOpenFile={onOpenFile}
      onOpenUrl={onOpenUrl}
      schemes={{ agent: ({ target, label }) => cite({ session: target, label }) }}
    >
      {markdown}
    </Markdown>
  );
}
