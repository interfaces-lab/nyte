import type { Connection } from "@nyte-ai/sdk/connect";
import type {
  IdChat,
  ModelsView,
  StoreModel,
  StoreThinking,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement, Ref } from "react";
import { Composer } from "../composer/composer.tsx";
import { NO_INTAKE, nextIntake, takeFiles } from "../composer/composer-files.ts";
import { attachmentUploader } from "@nyte-ai/sdk/connect";
import type { ComposerFocus, ComposerSubmitPayload } from "../composer/composer.tsx";
import {
  composerDrafts,
  useComposerDraft,
  useDraftAttempt,
  useDraftStart,
} from "../composer/drafts.ts";
import type { DraftOwner } from "../composer/drafts.ts";
import { nextDraft } from "@nyte-ai/sdk/view";
import type { ComposerDraftEvent, ComposerView } from "@nyte-ai/sdk/view";
import { typedSince } from "../composer/typed-while-sending.ts";
import { composerSource } from "../composer/use-suggestions.tsx";
import { WorkspaceContextBar } from "../composer/context-bar.tsx";
import { HarnessBar } from "../composer/harness-bar.tsx";
import { useHostName } from "../composer/host-name.ts";
import { bringChanges } from "../hosts/bring-changes.ts";
import {
  modelsFor,
  nyteModel,
  providerAnswerer,
  providerModel,
  READING_TOOLS,
  readyAgents,
  runsOwnModel,
} from "../composer/harness.ts";
import type { Answerer } from "../composer/harness.ts";
import { lastUsed, recordUse } from "../composer/last-used.ts";
import { usePersisted } from "../lib/persisted.ts";
import { useMentionFiles } from "../lib/use-folder-files.ts";
import { useSuggestionCatalog } from "../composer/use-suggestion-catalog.ts";
import { useCatalogFeed, useGitFeed } from "@nyte-ai/sdk/react";
import { TrustOffer } from "./folder-trust.tsx";
import { errorMessage } from "../../shared/error-message.ts";

const styles = create({
  screen: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
    minHeight: 0,
  },
  column: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: "min(608px, calc(100% - 40px))",
  },
  failure: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingInlineStart: space.s1,
  },
  error: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  cause: { overflowWrap: "anywhere" },
});

export interface NewChatScreenProps {
  readonly draftId: string;
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly workspaces: readonly WorkspacesWorkspace[];
  readonly modelsView: ModelsView | undefined;
  readonly disabled?: boolean;
  readonly inputRef?: Ref<ComposerFocus>;
  readonly onSelectFolder: (folder: string | undefined) => void;
  readonly onPickFolder: () => void;
  readonly onCreatedChat: (chatId: IdChat) => void;
  readonly onShowDraft?: (() => void) | undefined;
}

export function NewChatScreen({
  draftId,
  connection,
  folder,
  workspaces,
  modelsView,
  disabled = false,
  inputRef,
  onSelectFolder,
  onPickFolder,
  onCreatedChat,
  onShowDraft,
}: NewChatScreenProps): ReactElement {
  const owner: DraftOwner = `tab:${draftId}`;
  const draft = useComposerDraft(owner).composer;
  const patchDraft = (event: ComposerDraftEvent): void => {
    if (event.kind !== "detached" && composerDrafts.start(owner).folder === undefined) {
      composerDrafts.choose(owner, { folder: folder ?? null });
    }
    composerDrafts.update(owner, (current) => nextDraft(current, event));
  };
  const [intake, setIntake] = useState(NO_INTAKE);
  const { starting, failure } = useDraftAttempt(owner);
  const shown = useRef(false);

  useMountEffect(() => {
    shown.current = true;

    return () => {
      shown.current = false;
    };
  });
  const claimChat = (): IdChat => composerDrafts.claimChat(owner);

  const catalog = useCatalogFeed(connection, folder);
  const suggestionCatalog = useSuggestionCatalog(connection, catalog);
  const mentions = useMentionFiles(connection, folder);
  const gitFeed = useGitFeed(connection, folder);
  const repository = gitFeed.status === "ready" ? gitFeed.data.repository : undefined;

  const host = useHostName(connection);
  const start = useDraftStart(owner);
  const last = usePersisted(lastUsed);
  const localPick = start.answers;
  const chosen = start.model ?? modelsView?.default.model;
  const chosenThinking = start.thinking ?? modelsView?.default.thinking;
  const pickModel = (model: StoreModel, thinking: StoreThinking): void =>
    composerDrafts.choose(owner, { model, thinking });
  const external = localPick === undefined ? providerAnswerer(modelsView, chosen) : undefined;
  const answerer: Answerer = external ?? { kind: localPick ?? last.answers };
  const localModel = nyteModel(modelsView, last.nyte);
  const sendsLocal = external === undefined && runsOwnModel(modelsView, chosen);
  const sentModel = sendsLocal ? localModel?.model : chosen;
  const sentThinking = sendsLocal ? localModel?.thinking : chosenThinking;
  const sendWaits =
    external === undefined && localModel === undefined ? "Add a model provider first" : undefined;

  const handleSelectAnswerer = (next: Answerer): void => {
    if (next.kind === "chat" || next.kind === "code") {
      composerDrafts.choose(
        owner,
        runsOwnModel(modelsView, chosen) && localModel !== undefined
          ? { answers: next.kind, ...localModel }
          : { answers: next.kind },
      );

      return;
    }
    composerDrafts.choose(owner, {
      answers: undefined,
      ...providerModel(next.provider, last.agents[next.provider.id]),
    });
  };

  const keepStart = (): void => {
    if (sentModel === undefined) return;
    composerDrafts.choose(owner, {
      ...(answerer.kind === "chat" || answerer.kind === "code" ? { answers: answerer.kind } : {}),
      model: sentModel,
      ...(sentThinking === undefined ? {} : { thinking: sentThinking }),
    });
  };

  const worktree = repository === undefined ? undefined : start.worktree;

  const handleSubmit = async (
    payload: ComposerSubmitPayload,
    sentBefore?: ComposerView,
  ): Promise<void> => {
    const sent = sentBefore ?? composerDrafts.get(owner).composer;
    const files = payload.attachments.map((attachment) => attachment.upload.path);
    const chatId = claimChat();
    const entryId = composerDrafts.beginSend(
      owner,
      { text: payload.text, files },
      sentBefore === undefined ? undefined : failure,
    );

    if (entryId === undefined) return;
    const chat = {
      id: chatId,
      ...(folder !== undefined ? { folder } : {}),
      ...(sentModel !== undefined ? { model: sentModel } : {}),
      ...(sentThinking !== undefined ? { thinking: sentThinking } : {}),
      ...(answerer.kind === "chat" ? { tools: [...READING_TOOLS] } : {}),
      ...(worktree === undefined || worktree.bring !== undefined ? {} : { worktree }),
    };
    const entry = {
      chat: chatId,
      id: entryId,
      text: payload.text,
      files: files.map((path) => ({ path })),
    } as const;
    try {
      const brought =
        worktree?.bring === undefined || folder === undefined
          ? undefined
          : await bringChanges({ chat: chatId, from: worktree.bring, to: folder });

      await connection.call(
        "chats.create",
        brought === undefined ? chat : { ...chat, folder: brought.folder },
      );
      if (brought !== undefined && brought.left.length > 0) {
        toast.add({
          type: "warning",
          title: "Some changes stayed behind",
          description: brought.left.map(({ path, reason }) => `${path} ${reason}`).join("\n"),
        });
      }
      if (sentModel !== undefined) {
        recordUse(
          connection,
          modelsView,
          { model: sentModel, ...(sentThinking === undefined ? {} : { thinking: sentThinking }) },
          answerer.kind === "chat" || answerer.kind === "code" ? answerer.kind : undefined,
        );
      }
      await connection.call("chats.send", entry);
      const typed = typedSince(sent, composerDrafts.get(owner).composer);
      if (typed !== undefined) {
        composerDrafts.update(`chat:${chatId}`, (current) =>
          nextDraft(current, { kind: "unsent", view: typed }),
        );
      }
      composerDrafts.forget(owner);
      setIntake(NO_INTAKE);
      onCreatedChat(chatId);
    } catch (error: unknown) {
      const cause = errorMessage(error);
      composerDrafts.failSend(owner, { cause, payload, sent });
      if (shown.current || composerDrafts.read(owner) === undefined) return;
      toast.add({
        type: "error",
        title: "Couldn’t start the chat.",
        description: cause,
        ...(onShowDraft === undefined
          ? {}
          : { actionProps: { children: "Open Draft", onClick: onShowDraft } }),
      });
    }
  };

  return (
    <div data-blank-conversation="" {...props(styles.screen)}>
      <div {...props(styles.column)}>
        <HarnessBar
          answerer={answerer}
          host={host}
          agents={readyAgents(modelsView)}
          off={modelsView?.disabled ?? []}
          needsProvider={localModel === undefined}
          disabled={disabled}
          onSelect={handleSelectAnswerer}
          onSwitch={(provider, enabled) =>
            void connection
              .call("models.set_enabled", { provider, enabled })
              .catch((error: unknown) =>
                toast.add({
                  type: "error",
                  title: "Couldn’t switch that agent on or off.",
                  description: errorMessage(error),
                }),
              )
          }
        />
        <Composer
          variant="new-chat"
          receivesExcerpts
          document={draft.document}
          onDocumentChange={(document) => {
            if (document.text !== draft.document.text && failure !== undefined) {
              composerDrafts.setAttempt(owner, { starting });
            }
            if (draft.document.text === "" && document.text !== "") keepStart();
            patchDraft({ kind: "typed", document });
          }}
          onSubmit={(payload) => handleSubmit(payload)}
          offline={disabled}
          modelsView={modelsView === undefined ? undefined : modelsFor(modelsView, answerer)}
          model={sentModel}
          thinking={sentThinking}
          sendWaits={sendWaits ?? (starting ? "Wait for the chat to start" : undefined)}
          onSelectModel={pickModel}
          onStarModel={(model, starred) =>
            void connection.call("models.set_listing", { model, starred }).catch((error: unknown) =>
              toast.add({
                type: "error",
                title: "Couldn’t star the model.",
                description: errorMessage(error),
              }),
            )
          }
          attachments={draft.attachments}
          attachmentBusy={intake.reads !== 0}
          attachmentError={intake.error}
          onFilesSelected={(files, signal) =>
            takeFiles({
              files,
              upload: attachmentUploader(claimChat()),
              signal,
              step: (event) => setIntake((current) => nextIntake(current, event)),
              attach: (taken) => patchDraft({ kind: "attached", attachments: taken }),
            })
          }
          onRemoveAttachment={(id) => {
            patchDraft({ kind: "detached", id });
            setIntake((current) => nextIntake(current, { kind: "cleared" }));
          }}
          suggestionCatalog={
            suggestionCatalog.status === "ready"
              ? { status: "ready", data: { ...suggestionCatalog.data, commands: [] } }
              : suggestionCatalog
          }
          mentionFiles={{
            ...composerSource(mentions.data, mentions.isError),
            load: mentions.load,
          }}
          folder={folder}
          inputRef={inputRef}
          scope={
            <WorkspaceContextBar
              connection={connection}
              folder={folder}
              workspaces={workspaces}
              repository={repository}
              worktree={{
                worktree: start.worktree,
                onChange: (next) => composerDrafts.choose(owner, { worktree: next }),
              }}
              onSelectFolder={onSelectFolder}
              onPickFolder={onPickFolder}
            />
          }
        />
        {failure !== undefined && (
          <div {...props(styles.failure)}>
            <div role="alert" {...props(intent.danger, styles.error)}>
              <span>Couldn’t start the chat.</span>
              <span {...props(text.sm, styles.cause)}>{failure.cause}</span>
            </div>
            <Button
              size="xs"
              loading={starting}
              disabled={disabled}
              onClick={() => void handleSubmit(failure.payload, failure.sent)}
            >
              Try Again
            </Button>
          </div>
        )}
      </div>
      {folder !== undefined && catalog.status === "ready" && !catalog.data.trusted && (
        <TrustOffer key={folder} connection={connection} folder={folder} catalog={catalog.data} />
      )}
    </div>
  );
}
