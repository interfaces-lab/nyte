import {
  AssetField,
  getPermissionsAsync,
  MediaType,
  PermissionStatus,
  Query,
  requestPermissionsAsync,
} from "expo-media-library";
import { photoAccess } from "../../modules/nyte-photo-access/src/nyte-photo-access.ts";

/**
 * A recent item from the library. A photo's `uri` is its file. A video's is its `ph://` id, which
 * React Native's image loader draws as its poster frame and the exporter reads.
 */
export type RecentPhoto =
  | { readonly kind: "photo"; readonly id: string; readonly uri: string }
  | { readonly kind: "video"; readonly id: string; readonly uri: string; readonly seconds: number };

export type PhotoAccess =
  | { readonly kind: "granted"; readonly photos: readonly RecentPhoto[] }
  | { readonly kind: "limited"; readonly photos: readonly RecentPhoto[] }
  | { readonly kind: "undetermined" }
  | { readonly kind: "denied" };

/** The newest `limit` photos and videos the library shares with the app, or its access state. */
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
    .exe();

  const photos = await Promise.all(
    assets.map(async (asset): Promise<RecentPhoto> => {
      if ((await asset.getMediaType()) !== MediaType.VIDEO) {
        return { kind: "photo", id: asset.id, uri: await asset.getUri() };
      }

      const milliseconds = (await asset.getDuration()) ?? 0;

      return { kind: "video", id: asset.id, uri: asset.id, seconds: milliseconds / 1000 };
    }),
  );

  return permission.accessPrivileges === "limited"
    ? { kind: "limited", photos }
    : { kind: "granted", photos };
}

export async function requestPhotoAccess(limit: number): Promise<PhotoAccess> {
  await requestPermissionsAsync(false, ["photo"]);

  return readRecentPhotos(limit);
}

/** Shows the system sheet that changes which photos a limited library shares. */
export function chooseSharedPhotos(): Promise<void> {
  return photoAccess.presentLimitedPicker();
}
