import type { Dispatch, SetStateAction } from "react";
import { useMMKVString } from "react-native-mmkv";
import type { SessionId } from "@nyte-ai/sdk";
import { useHost } from "../computers/host-context.tsx";
import { draftKey } from "../answers/send-answer.ts";
import { parseStagedFiles } from "../media/staged-files.ts";
import type { StagedFile } from "../media/staged-files.ts";
import { parseStagedPhotos } from "../media/staged-photos.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";

/** The composer's text for a chat, or for New Agent without one, kept in the active host's store. */
export function useChatDraft(sessionId?: SessionId): [string, Dispatch<SetStateAction<string>>] {
  const store = useHost().store;
  const [draft, save] = useMMKVString(draftKey(sessionId), store.data);

  const setDraft: Dispatch<SetStateAction<string>> = (next) => {
    save((previous) => {
      const value = typeof next === "function" ? next(previous ?? "") : next;

      return value === "" ? undefined : value;
    });
  };

  return [draft ?? "", setDraft];
}

/** Changes a list of staged photos into the next one. */
export type PhotosUpdate = (current: readonly StagedPhoto[]) => readonly StagedPhoto[];

/**
 * The photos staged beside a draft, with their markup, kept in the active host's store next to the
 * text. Markup and a refused send write here too, so they reach the composer after it unmounts.
 */
export function useStagedPhotos(sessionId?: SessionId) {
  const store = useHost().store;
  const [text, save] = useMMKVString(photosKey(sessionId), store.data);

  const update = (next: PhotosUpdate) => {
    save((previous) => {
      const photos = next(parseStagedPhotos(previous));

      return photos.length === 0 ? undefined : JSON.stringify(photos);
    });
  };

  return { photos: parseStagedPhotos(text), update };
}

/** Changes a list of staged files into the next one. */
export type FilesUpdate = (current: readonly StagedFile[]) => readonly StagedFile[];

/**
 * The files staged beside a draft, kept in the active host's store like its photos. The store
 * holds each file's name, type and the URI of this app's copy, never its bytes.
 */
export function useStagedFiles(sessionId?: SessionId) {
  const store = useHost().store;
  const [text, save] = useMMKVString(filesKey(sessionId), store.data);

  const update = (next: FilesUpdate) => {
    save((previous) => {
      const files = next(parseStagedFiles(previous));

      return files.length === 0 ? undefined : JSON.stringify(files);
    });
  };

  return { files: parseStagedFiles(text), update };
}

function filesKey(session: SessionId | undefined): string {
  return JSON.stringify(["files", session ?? "new"]);
}

function photosKey(session: SessionId | undefined): string {
  return JSON.stringify(["photos", session ?? "new"]);
}
