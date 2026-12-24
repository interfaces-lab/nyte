// Written by kit/boards.mjs from kit/scenes/settings-server.mjs.
import { SettingsServer as SettingsServerDrawn } from "../kit/out/scenes/settings-server.js";
import { SettingsServerUpdate as SettingsServerUpdateDrawn } from "../kit/out/scenes/settings-server-update.js";
import { SettingsServerStarting as SettingsServerStartingDrawn } from "../kit/out/scenes/settings-server-starting.js";
import { SettingsServerRestarting as SettingsServerRestartingDrawn } from "../kit/out/scenes/settings-server-restarting.js";
import { SettingsServerStopped as SettingsServerStoppedDrawn } from "../kit/out/scenes/settings-server-stopped.js";
import { SettingsServerWeb as SettingsServerWebDrawn } from "../kit/out/scenes/settings-server-web.js";
import { SettingsServerCopied as SettingsServerCopiedDrawn } from "../kit/out/scenes/settings-server-copied.js";
import { SettingsServerAwakeMenu as SettingsServerAwakeMenuDrawn } from "../kit/out/scenes/settings-server-awake-menu.js";
import { SettingsServerSnapshotsMenu as SettingsServerSnapshotsMenuDrawn } from "../kit/out/scenes/settings-server-snapshots-menu.js";
import { SettingsServerTailscaleOff as SettingsServerTailscaleOffDrawn } from "../kit/out/scenes/settings-server-tailscale-off.js";
import { SettingsServerTailscaleStarting as SettingsServerTailscaleStartingDrawn } from "../kit/out/scenes/settings-server-tailscale-starting.js";
import { SettingsServerTailscaleNeedsLogin as SettingsServerTailscaleNeedsLoginDrawn } from "../kit/out/scenes/settings-server-tailscale-needs-login.js";
import { SettingsServerTailscaleFinishLogin as SettingsServerTailscaleFinishLoginDrawn } from "../kit/out/scenes/settings-server-tailscale-finish-login.js";
import { SettingsServerTailscaleRunning as SettingsServerTailscaleRunningDrawn } from "../kit/out/scenes/settings-server-tailscale-running.js";
import { SettingsServerTailscaleStopped as SettingsServerTailscaleStoppedDrawn } from "../kit/out/scenes/settings-server-tailscale-stopped.js";
import { SettingsServerTailscalePending as SettingsServerTailscalePendingDrawn } from "../kit/out/scenes/settings-server-tailscale-pending.js";
import { SettingsServerTailscaleNoCertificate as SettingsServerTailscaleNoCertificateDrawn } from "../kit/out/scenes/settings-server-tailscale-no-certificate.js";
import { SettingsServerTailscaleError as SettingsServerTailscaleErrorDrawn } from "../kit/out/scenes/settings-server-tailscale-error.js";
import { SettingsServerDevicesNone as SettingsServerDevicesNoneDrawn } from "../kit/out/scenes/settings-server-devices-none.js";
import { SettingsServerDevicesLoading as SettingsServerDevicesLoadingDrawn } from "../kit/out/scenes/settings-server-devices-loading.js";
import { SettingsServerDevicesError as SettingsServerDevicesErrorDrawn } from "../kit/out/scenes/settings-server-devices-error.js";
import { SettingsServerDevicesMany as SettingsServerDevicesManyDrawn } from "../kit/out/scenes/settings-server-devices-many.js";
import { SettingsServerDetails as SettingsServerDetailsDrawn } from "../kit/out/scenes/settings-server-details.js";
import { SettingsServerDetailsDeveloper as SettingsServerDetailsDeveloperDrawn } from "../kit/out/scenes/settings-server-details-developer.js";
import { SettingsServerDetailsUnknown as SettingsServerDetailsUnknownDrawn } from "../kit/out/scenes/settings-server-details-unknown.js";
import { SettingsServerQuestionRestart as SettingsServerQuestionRestartDrawn } from "../kit/out/scenes/settings-server-question-restart.js";
import { SettingsServerQuestionUpdate as SettingsServerQuestionUpdateDrawn } from "../kit/out/scenes/settings-server-question-update.js";
import { SettingsServerQuestionStop as SettingsServerQuestionStopDrawn } from "../kit/out/scenes/settings-server-question-stop.js";
import { SettingsServerQuestionUnknown as SettingsServerQuestionUnknownDrawn } from "../kit/out/scenes/settings-server-question-unknown.js";
import { SettingsPair as SettingsPairDrawn } from "../kit/out/scenes/settings-pair.js";
import { SettingsPairOpening as SettingsPairOpeningDrawn } from "../kit/out/scenes/settings-pair-opening.js";
import { SettingsPairAddressPending as SettingsPairAddressPendingDrawn } from "../kit/out/scenes/settings-pair-address-pending.js";
import { SettingsPairExpired as SettingsPairExpiredDrawn } from "../kit/out/scenes/settings-pair-expired.js";
import { SettingsPairFailed as SettingsPairFailedDrawn } from "../kit/out/scenes/settings-pair-failed.js";
import { SettingsPairRequest as SettingsPairRequestDrawn } from "../kit/out/scenes/settings-pair-request.js";
import { SettingsPairAnswering as SettingsPairAnsweringDrawn } from "../kit/out/scenes/settings-pair-answering.js";
import { SettingsPairPaired as SettingsPairPairedDrawn } from "../kit/out/scenes/settings-pair-paired.js";
import { SettingsUnpair as SettingsUnpairDrawn } from "../kit/out/scenes/settings-unpair.js";
import { SettingsUnpairPending as SettingsUnpairPendingDrawn } from "../kit/out/scenes/settings-unpair-pending.js";
import { SettingsTailscaleSignOut as SettingsTailscaleSignOutDrawn } from "../kit/out/scenes/settings-tailscale-sign-out.js";

export function SettingsServer() {
  return <SettingsServerDrawn />;
}

export function SettingsServerUpdate() {
  return <SettingsServerUpdateDrawn />;
}

export function SettingsServerStarting() {
  return <SettingsServerStartingDrawn />;
}

export function SettingsServerRestarting() {
  return <SettingsServerRestartingDrawn />;
}

export function SettingsServerStopped() {
  return <SettingsServerStoppedDrawn />;
}

export function SettingsServerWeb() {
  return <SettingsServerWebDrawn />;
}

export function SettingsServerCopied() {
  return <SettingsServerCopiedDrawn />;
}

export function SettingsServerAwakeMenu() {
  return <SettingsServerAwakeMenuDrawn />;
}

export function SettingsServerSnapshotsMenu() {
  return <SettingsServerSnapshotsMenuDrawn />;
}

export function SettingsServerTailscaleOff() {
  return <SettingsServerTailscaleOffDrawn />;
}

export function SettingsServerTailscaleStarting() {
  return <SettingsServerTailscaleStartingDrawn />;
}

export function SettingsServerTailscaleNeedsLogin() {
  return <SettingsServerTailscaleNeedsLoginDrawn />;
}

export function SettingsServerTailscaleFinishLogin() {
  return <SettingsServerTailscaleFinishLoginDrawn />;
}

export function SettingsServerTailscaleRunning() {
  return <SettingsServerTailscaleRunningDrawn />;
}

export function SettingsServerTailscaleStopped() {
  return <SettingsServerTailscaleStoppedDrawn />;
}

export function SettingsServerTailscalePending() {
  return <SettingsServerTailscalePendingDrawn />;
}

export function SettingsServerTailscaleNoCertificate() {
  return <SettingsServerTailscaleNoCertificateDrawn />;
}

export function SettingsServerTailscaleError() {
  return <SettingsServerTailscaleErrorDrawn />;
}

export function SettingsServerDevicesNone() {
  return <SettingsServerDevicesNoneDrawn />;
}

export function SettingsServerDevicesLoading() {
  return <SettingsServerDevicesLoadingDrawn />;
}

export function SettingsServerDevicesError() {
  return <SettingsServerDevicesErrorDrawn />;
}

export function SettingsServerDevicesMany() {
  return <SettingsServerDevicesManyDrawn />;
}

export function SettingsServerDetails() {
  return <SettingsServerDetailsDrawn />;
}

export function SettingsServerDetailsDeveloper() {
  return <SettingsServerDetailsDeveloperDrawn />;
}

export function SettingsServerDetailsUnknown() {
  return <SettingsServerDetailsUnknownDrawn />;
}

export function SettingsServerQuestionRestart() {
  return <SettingsServerQuestionRestartDrawn />;
}

export function SettingsServerQuestionUpdate() {
  return <SettingsServerQuestionUpdateDrawn />;
}

export function SettingsServerQuestionStop() {
  return <SettingsServerQuestionStopDrawn />;
}

export function SettingsServerQuestionUnknown() {
  return <SettingsServerQuestionUnknownDrawn />;
}

export function SettingsPair() {
  return <SettingsPairDrawn />;
}

export function SettingsPairOpening() {
  return <SettingsPairOpeningDrawn />;
}

export function SettingsPairAddressPending() {
  return <SettingsPairAddressPendingDrawn />;
}

export function SettingsPairExpired() {
  return <SettingsPairExpiredDrawn />;
}

export function SettingsPairFailed() {
  return <SettingsPairFailedDrawn />;
}

export function SettingsPairRequest() {
  return <SettingsPairRequestDrawn />;
}

export function SettingsPairAnswering() {
  return <SettingsPairAnsweringDrawn />;
}

export function SettingsPairPaired() {
  return <SettingsPairPairedDrawn />;
}

export function SettingsUnpair() {
  return <SettingsUnpairDrawn />;
}

export function SettingsUnpairPending() {
  return <SettingsUnpairPendingDrawn />;
}

export function SettingsTailscaleSignOut() {
  return <SettingsTailscaleSignOutDrawn />;
}
