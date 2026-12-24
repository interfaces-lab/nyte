// Written by kit/boards.mjs from kit/scenes/settings-providers.mjs.
import { SettingsModels as SettingsModelsDrawn } from "../kit/out/scenes/settings-models.js";
import { SettingsModelsLoading as SettingsModelsLoadingDrawn } from "../kit/out/scenes/settings-models-loading.js";
import { SettingsModelsError as SettingsModelsErrorDrawn } from "../kit/out/scenes/settings-models-error.js";
import { SettingsModelsProblems as SettingsModelsProblemsDrawn } from "../kit/out/scenes/settings-models-problems.js";
import { SettingsModelsNone as SettingsModelsNoneDrawn } from "../kit/out/scenes/settings-models-none.js";
import { SettingsModelsAllAdded as SettingsModelsAllAddedDrawn } from "../kit/out/scenes/settings-models-all-added.js";
import { SettingsModelsSearchUnkeyed as SettingsModelsSearchUnkeyedDrawn } from "../kit/out/scenes/settings-models-search-unkeyed.js";
import { SettingsModelsSearchHidden as SettingsModelsSearchHiddenDrawn } from "../kit/out/scenes/settings-models-search-hidden.js";
import { SettingsModelsSearchMenu as SettingsModelsSearchMenuDrawn } from "../kit/out/scenes/settings-models-search-menu.js";
import { SettingsProviderRow as SettingsProviderRowDrawn } from "../kit/out/scenes/settings-provider-row.js";
import { SettingsProviderRowKinds as SettingsProviderRowKindsDrawn } from "../kit/out/scenes/settings-provider-row-kinds.js";
import { SettingsProviderRowAdding as SettingsProviderRowAddingDrawn } from "../kit/out/scenes/settings-provider-row-adding.js";
import { SettingsProviderRowSingle as SettingsProviderRowSingleDrawn } from "../kit/out/scenes/settings-provider-row-single.js";
import { SettingsProviderRowRecommended as SettingsProviderRowRecommendedDrawn } from "../kit/out/scenes/settings-provider-row-recommended.js";
import { SettingsProviderRowWaiting as SettingsProviderRowWaitingDrawn } from "../kit/out/scenes/settings-provider-row-waiting.js";
import { SettingsProviderMenu as SettingsProviderMenuDrawn } from "../kit/out/scenes/settings-provider-menu.js";
import { SettingsProviderMenuAccounts as SettingsProviderMenuAccountsDrawn } from "../kit/out/scenes/settings-provider-menu-accounts.js";
import { SettingsProviderMenuAgent as SettingsProviderMenuAgentDrawn } from "../kit/out/scenes/settings-provider-menu-agent.js";
import { SettingsProviderMenuLoading as SettingsProviderMenuLoadingDrawn } from "../kit/out/scenes/settings-provider-menu-loading.js";
import { SettingsConnectMenu as SettingsConnectMenuDrawn } from "../kit/out/scenes/settings-connect-menu.js";
import { SettingsSignIn as SettingsSignInDrawn } from "../kit/out/scenes/settings-sign-in.js";
import { SettingsSignInCode as SettingsSignInCodeDrawn } from "../kit/out/scenes/settings-sign-in-code.js";
import { SettingsSignInCodeSending as SettingsSignInCodeSendingDrawn } from "../kit/out/scenes/settings-sign-in-code-sending.js";
import { SettingsSignInFinishing as SettingsSignInFinishingDrawn } from "../kit/out/scenes/settings-sign-in-finishing.js";
import { SettingsSignInDevice as SettingsSignInDeviceDrawn } from "../kit/out/scenes/settings-sign-in-device.js";
import { SettingsSignInDeviceCopied as SettingsSignInDeviceCopiedDrawn } from "../kit/out/scenes/settings-sign-in-device-copied.js";
import { SettingsSignInDeviceCopyFailed as SettingsSignInDeviceCopyFailedDrawn } from "../kit/out/scenes/settings-sign-in-device-copy-failed.js";
import { SettingsSignInChoice as SettingsSignInChoiceDrawn } from "../kit/out/scenes/settings-sign-in-choice.js";
import { SettingsSignInPrompt as SettingsSignInPromptDrawn } from "../kit/out/scenes/settings-sign-in-prompt.js";
import { SettingsSignInSecret as SettingsSignInSecretDrawn } from "../kit/out/scenes/settings-sign-in-secret.js";
import { SettingsApiKey as SettingsApiKeyDrawn } from "../kit/out/scenes/settings-api-key.js";
import { SettingsApiKeyShown as SettingsApiKeyShownDrawn } from "../kit/out/scenes/settings-api-key-shown.js";
import { SettingsApiKeySaving as SettingsApiKeySavingDrawn } from "../kit/out/scenes/settings-api-key-saving.js";
import { SettingsRenameAccount as SettingsRenameAccountDrawn } from "../kit/out/scenes/settings-rename-account.js";
import { SettingsRenameAccountSaving as SettingsRenameAccountSavingDrawn } from "../kit/out/scenes/settings-rename-account-saving.js";
import { SettingsProviderModels as SettingsProviderModelsDrawn } from "../kit/out/scenes/settings-provider-models.js";
import { SettingsProviderModelsFilter as SettingsProviderModelsFilterDrawn } from "../kit/out/scenes/settings-provider-models-filter.js";
import { SettingsProviderModelsNoMatch as SettingsProviderModelsNoMatchDrawn } from "../kit/out/scenes/settings-provider-models-no-match.js";
import { SettingsProviderModelsHarness as SettingsProviderModelsHarnessDrawn } from "../kit/out/scenes/settings-provider-models-harness.js";
import { SettingsAddProvider as SettingsAddProviderDrawn } from "../kit/out/scenes/settings-add-provider.js";
import { SettingsAddProviderSearch as SettingsAddProviderSearchDrawn } from "../kit/out/scenes/settings-add-provider-search.js";
import { SettingsAddProviderNoMatch as SettingsAddProviderNoMatchDrawn } from "../kit/out/scenes/settings-add-provider-no-match.js";
import { SettingsSearchKey as SettingsSearchKeyDrawn } from "../kit/out/scenes/settings-search-key.js";
import { SettingsSearchKeySaved as SettingsSearchKeySavedDrawn } from "../kit/out/scenes/settings-search-key-saved.js";
import { SettingsSecrets as SettingsSecretsDrawn } from "../kit/out/scenes/settings-secrets.js";
import { SettingsSecretsRemoving as SettingsSecretsRemovingDrawn } from "../kit/out/scenes/settings-secrets-removing.js";
import { SettingsSecretsEmpty as SettingsSecretsEmptyDrawn } from "../kit/out/scenes/settings-secrets-empty.js";
import { SettingsSecretsLoading as SettingsSecretsLoadingDrawn } from "../kit/out/scenes/settings-secrets-loading.js";

export function SettingsModels() {
  return <SettingsModelsDrawn />;
}

export function SettingsModelsLoading() {
  return <SettingsModelsLoadingDrawn />;
}

export function SettingsModelsError() {
  return <SettingsModelsErrorDrawn />;
}

export function SettingsModelsProblems() {
  return <SettingsModelsProblemsDrawn />;
}

export function SettingsModelsNone() {
  return <SettingsModelsNoneDrawn />;
}

export function SettingsModelsAllAdded() {
  return <SettingsModelsAllAddedDrawn />;
}

export function SettingsModelsSearchUnkeyed() {
  return <SettingsModelsSearchUnkeyedDrawn />;
}

export function SettingsModelsSearchHidden() {
  return <SettingsModelsSearchHiddenDrawn />;
}

export function SettingsModelsSearchMenu() {
  return <SettingsModelsSearchMenuDrawn />;
}

export function SettingsProviderRow() {
  return <SettingsProviderRowDrawn />;
}

export function SettingsProviderRowKinds() {
  return <SettingsProviderRowKindsDrawn />;
}

export function SettingsProviderRowAdding() {
  return <SettingsProviderRowAddingDrawn />;
}

export function SettingsProviderRowSingle() {
  return <SettingsProviderRowSingleDrawn />;
}

export function SettingsProviderRowRecommended() {
  return <SettingsProviderRowRecommendedDrawn />;
}

export function SettingsProviderRowWaiting() {
  return <SettingsProviderRowWaitingDrawn />;
}

export function SettingsProviderMenu() {
  return <SettingsProviderMenuDrawn />;
}

export function SettingsProviderMenuAccounts() {
  return <SettingsProviderMenuAccountsDrawn />;
}

export function SettingsProviderMenuAgent() {
  return <SettingsProviderMenuAgentDrawn />;
}

export function SettingsProviderMenuLoading() {
  return <SettingsProviderMenuLoadingDrawn />;
}

export function SettingsConnectMenu() {
  return <SettingsConnectMenuDrawn />;
}

export function SettingsSignIn() {
  return <SettingsSignInDrawn />;
}

export function SettingsSignInCode() {
  return <SettingsSignInCodeDrawn />;
}

export function SettingsSignInCodeSending() {
  return <SettingsSignInCodeSendingDrawn />;
}

export function SettingsSignInFinishing() {
  return <SettingsSignInFinishingDrawn />;
}

export function SettingsSignInDevice() {
  return <SettingsSignInDeviceDrawn />;
}

export function SettingsSignInDeviceCopied() {
  return <SettingsSignInDeviceCopiedDrawn />;
}

export function SettingsSignInDeviceCopyFailed() {
  return <SettingsSignInDeviceCopyFailedDrawn />;
}

export function SettingsSignInChoice() {
  return <SettingsSignInChoiceDrawn />;
}

export function SettingsSignInPrompt() {
  return <SettingsSignInPromptDrawn />;
}

export function SettingsSignInSecret() {
  return <SettingsSignInSecretDrawn />;
}

export function SettingsApiKey() {
  return <SettingsApiKeyDrawn />;
}

export function SettingsApiKeyShown() {
  return <SettingsApiKeyShownDrawn />;
}

export function SettingsApiKeySaving() {
  return <SettingsApiKeySavingDrawn />;
}

export function SettingsRenameAccount() {
  return <SettingsRenameAccountDrawn />;
}

export function SettingsRenameAccountSaving() {
  return <SettingsRenameAccountSavingDrawn />;
}

export function SettingsProviderModels() {
  return <SettingsProviderModelsDrawn />;
}

export function SettingsProviderModelsFilter() {
  return <SettingsProviderModelsFilterDrawn />;
}

export function SettingsProviderModelsNoMatch() {
  return <SettingsProviderModelsNoMatchDrawn />;
}

export function SettingsProviderModelsHarness() {
  return <SettingsProviderModelsHarnessDrawn />;
}

export function SettingsAddProvider() {
  return <SettingsAddProviderDrawn />;
}

export function SettingsAddProviderSearch() {
  return <SettingsAddProviderSearchDrawn />;
}

export function SettingsAddProviderNoMatch() {
  return <SettingsAddProviderNoMatchDrawn />;
}

export function SettingsSearchKey() {
  return <SettingsSearchKeyDrawn />;
}

export function SettingsSearchKeySaved() {
  return <SettingsSearchKeySavedDrawn />;
}

export function SettingsSecrets() {
  return <SettingsSecretsDrawn />;
}

export function SettingsSecretsRemoving() {
  return <SettingsSecretsRemovingDrawn />;
}

export function SettingsSecretsEmpty() {
  return <SettingsSecretsEmptyDrawn />;
}

export function SettingsSecretsLoading() {
  return <SettingsSecretsLoadingDrawn />;
}
