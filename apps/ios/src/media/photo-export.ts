import { Share } from "react-native";
import { Asset, requestPermissionsAsync } from "expo-media-library";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";
import { dataUriBytes, photoFileName } from "./photo-file.ts";

/** A photo to share or save: where its bytes are, and the name it came with. */
export interface ExportedPhoto {
  readonly uri: string;
  readonly name: string | undefined;
}

export type SaveOutcome = "saved" | "denied";

async function photoFile(photo: ExportedPhoto): Promise<string> {
  if (photo.uri.startsWith("file://")) return photo.uri;
  const inline = dataUriBytes(photo.uri);
  let mime = inline?.mime;
  let bytes = inline?.bytes;

  if (bytes === undefined) {
    const response = await fetch(photo.uri);

    if (!response.ok) throw new Error(`The image didn't download (${String(response.status)}).`);
    mime = response.headers.get("content-type")?.split(";")[0]?.trim();
    bytes = new Uint8Array(await response.arrayBuffer());
  }

  const path = quickLook.createFile(photoFileName(photo.name, mime ?? "image/jpeg"));

  await quickLook.appendFile(path, bytes);

  return `file://${path}`;
}

/** Opens the system share sheet for the photo. Resolves once the sheet closes. */
export async function sharePhoto(photo: ExportedPhoto): Promise<void> {
  await Share.share({ url: await photoFile(photo) });
}

/**
 * Adds the photo to the library. The first time, iOS asks for add-only access, which doesn't let
 * the app see the library. Resolves `denied` when that access is off.
 */
export async function savePhoto(photo: ExportedPhoto): Promise<SaveOutcome> {
  const permission = await requestPermissionsAsync(true);

  if (!permission.granted) return "denied";
  await Asset.create(await photoFile(photo));

  return "saved";
}
