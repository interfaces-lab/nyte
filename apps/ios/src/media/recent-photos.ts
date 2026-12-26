import {
  Asset,
  AssetField,
  getPermissionsAsync,
  MediaType,
  PermissionStatus,
  Query,
  requestPermissionsAsync,
} from "expo-media-library";
import { photoAccess } from "../../modules/nyte-photo-access/src/nyte-photo-access.ts";

export type RecentPhoto =
  | { readonly kind: "photo"; readonly id: string; readonly uri: string }
  | { readonly kind: "video"; readonly id: string; readonly uri: string; readonly seconds: number };

export type PhotoAccess =
  | { readonly kind: "granted"; readonly photos: readonly RecentPhoto[] }
  | { readonly kind: "limited"; readonly photos: readonly RecentPhoto[] }
  | { readonly kind: "undetermined" }
  | { readonly kind: "denied" };

export async function readRecentPhotos(limit: number): Promise<PhotoAccess> {
  const permission = await getPermissionsAsync(false, ["photo"]);

  if (!permission.granted) {
    return permission.status === PermissionStatus.UNDETERMINED
      ? { kind: "undetermined" }
      : { kind: "denied" };
  }

  const assets = await new Query()
    .within(AssetField.MEDIA_TYPE, [MediaType.IMAGE, MediaType.VIDEO])
    .orderBy({ key: AssetField.CREATION_TIME, ascending: false })
    .limit(limit)
    .exeForMetadata();

  const photos = assets.map(({ id, mediaType, duration }): RecentPhoto =>
    mediaType === MediaType.VIDEO
      ? { kind: "video", id, uri: id, seconds: (duration ?? 0) / 1000 }
      : { kind: "photo", id, uri: id },
  );

  return permission.accessPrivileges === "limited"
    ? { kind: "limited", photos }
    : { kind: "granted", photos };
}

/** The photo's own file. Photos downloads it first when only iCloud has it, so ask for one at a time. */
export function photoFile(id: string): Promise<string> {
  return new Asset(id).getUri();
}

export async function requestPhotoAccess(limit: number): Promise<PhotoAccess> {
  await requestPermissionsAsync(false, ["photo"]);

  return readRecentPhotos(limit);
}

export function chooseSharedPhotos(): Promise<void> {
  return photoAccess.presentLimitedPicker();
}
