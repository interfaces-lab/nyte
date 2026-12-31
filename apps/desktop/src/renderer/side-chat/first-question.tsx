import { attachmentUploader } from "@nyte-ai/sdk/connect";
import { useCatalogFeed, useTurnsFeed } from "@nyte-ai/sdk/react";
import { nextDraft, textView } from "@nyte-ai/sdk/view";
import type { ComposerDraftEvent } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Spinner } from "@nyte-ai/ui/spinner";
import { control, gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { use, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { NO_INTAKE, nextIntake, takeFiles } from "../composer/composer-files.ts";
import { Composer } from "../composer/composer.tsx";
import type { ComposerFocus } from "../composer/composer.tsx";
import { composerDrafts, useComposerDraft, useDraftStart } from "../composer/drafts.ts";
import { modelsFor } from "../composer/harness.ts";
import { useSuggestionCatalog } from "../composer/use-suggestion-catalog.ts";
import { composerSource } from "../composer/use-suggestions.tsx";
import { useMentionFiles } from "../lib/use-folder-files.ts";
import { ManageProviders } from "../models/picker.tsx";
import { conversation } from "../theme/schema.stylex.ts";
import type { SideChatShown } from "./side-chat-state.ts";
import { sideAnswerer, sideQuestionOwner, startSideChat } from "./side-chats.ts";
import type { SideChatHost } from "./side-chats.ts";

const styles = create({
  first: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
    flex: 1,
    minWidth: 0,
  },
  about: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.s2,
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBlockEnd: space.s3,
    boxSizing: "border-box",
  },
  region: {
    width: `min(${conversation.measure}, 100%)`,
    marginInline: "auto",
    paddingInline: conversation.gutter,
    paddingBottom: `calc(${control.heightXs} + ${space.s0_5} * 2 + ${space.px} * 2)`,
    boxSizing: "border-box",
  },
  note: { margin: 0, color: role.contentSecondary },
  error: { margin: 0, color: role.contentAccent },
  starting: {
    display: "flex",
    alignItems: "center",
    gap: gap.controls,
    color: role.contentTertiary,
  },
});

export function FirstQuestion({
  host,
  shown,
  inputRef,
}: {
  readonly host: SideChatHost;
  readonly shown: Exclude<SideChatShown, { readonly kind: "chat" }>;
  readonly inputRef: RefObject<ComposerFocus | null>;
}): ReactElement {
  const { connection, parent, folder } = host;
  const { modelsView, disabled } = host.screen;
  const starting = shown.kind === "starting";
  const owner = sideQuestionOwner(parent);
  const draft = useComposerDraft(owner).composer;
  const start = useDraftStart(owner);
  const [intake, setIntake] = useState(NO_INTAKE);
  const openProviders = use(ManageProviders);

  const feed = useTurnsFeed(connection, parent);
  const beside = feed.status === "ready" ? feed.data.chat : undefined;
  const { agent, choice } = sideAnswerer(modelsView, beside?.model);
  const picked =
    start.model === undefined ? choice : { model: start.model, thinking: start.thinking };
  const unanswerable = agent !== undefined && picked === undefined;

  const catalog = useCatalogFeed(connection, folder);
  const suggestions = useSuggestionCatalog(connection, catalog);
  const mentions = useMentionFiles(connection, folder);

  const patchDraft = (event: ComposerDraftEvent): void =>
    void composerDrafts.update(owner, (current) => nextDraft(current, event));

  const ask = async (): Promise<void> => {
    const id = composerDrafts.claimChat(owner);
    const sent = composerDrafts.get(owner).composer;
    const settled = composerDrafts.sending(sent);
    const entry = composerDrafts.messageId(owner, {
      text: sent.document.text.trim(),
      files: sent.attachments.map((attachment) => attachment.upload.path),
    });

    composerDrafts.forget(owner);
    await startSideChat(connection, parent, { id, entry, sent, choice: picked });
    settled();
  };

  return (
    <div {...props(styles.first)}>
      <div {...props(styles.about)}>
        {starting ? (
          <span {...props(text.sm, styles.starting)}>
            <Spinner />
            Starting the side chat
          </span>
        ) : (
          <p {...props(text.sm, styles.note)}>
            Ask about this chat while it works. Side chats read and search, but don't edit files.
            {agent !== undefined &&
              ` ${agent} runs its own tools, which Nyte can't limit to reading. ${
                unanswerable
                  ? "Add a model provider to ask here."
                  : "The model below answers instead."
              }`}
          </p>
        )}
        {unanswerable && openProviders !== undefined && (
          <Button size="xs" onClick={openProviders}>
            Add Model Provider
          </Button>
        )}
        {shown.kind === "new" && shown.error !== null && (
          <p role="alert" {...props(text.sm, styles.error)}>
            {shown.error}
          </p>
        )}
      </div>
      <div {...props(styles.region)}>
        <Composer
          variant="side-chat"
          document={starting ? textView(shown.question).document : draft.document}
          onDocumentChange={(document) => {
            if (!starting) patchDraft({ kind: "typed", document });
          }}
          onSubmit={ask}
          placeholder="Ask on the side"
          disabled={starting}
          offline={disabled}
          sendWaits={unanswerable ? "Add a model provider first" : undefined}
          modelsView={
            modelsView === undefined ? undefined : modelsFor(modelsView, { kind: "code" })
          }
          model={picked?.model ?? beside?.model}
          thinking={picked === undefined ? beside?.thinking : picked.thinking}
          onSelectModel={(model, thinking) => composerDrafts.choose(owner, { model, thinking })}
          attachments={starting ? [] : draft.attachments}
          reading={intake.reading}
          attachmentError={intake.error}
          onFilesSelected={(files, signal) =>
            takeFiles({
              files,
              upload: attachmentUploader(composerDrafts.claimChat(owner)),
              signal,
              step: (event) => setIntake((current) => nextIntake(current, event)),
              attach: (attachments) => patchDraft({ kind: "attached", attachments }),
            })
          }
          onRemoveAttachment={(id) => {
            patchDraft({ kind: "detached", id });
            setIntake((current) => nextIntake(current, { kind: "cleared" }));
          }}
          suggestionCatalog={
            suggestions.status === "ready"
              ? { status: "ready", data: { ...suggestions.data, commands: [] } }
              : suggestions
          }
          mentionFiles={{
            ...composerSource(mentions.data, mentions.isError),
            load: mentions.load,
          }}
          folder={folder}
          inputRef={inputRef}
        />
      </div>
    </div>
  );
}
