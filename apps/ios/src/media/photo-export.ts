import { Share } from "react-native";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { quickLook } from "../../modules/nyte-quick-look/src/nyte-quick-look.ts";
import { dataUriBytes, photoFileName } from "./photo-file.ts";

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

export async function sharePhoto(photo: ExportedPhoto): Promise<void> {
  await Share.share({ url: await photoFile(photo) });
}

export async function savePhoto(photo: ExportedPhoto): Promise<SaveOutcome> {
  const permission = await requestPermissionsAsync(true);

  if (!permission.granted) return "denied";
  await Asset.create(await photoFile(photo));

  return "saved";
}
