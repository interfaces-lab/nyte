// Written by kit/boards.mjs from kit/scenes/code-browser.mjs.
import { BrowserTab as BrowserTabDrawn } from "../kit/out/scenes/browser-tab.js";
import { BrowserTabBlank as BrowserTabBlankDrawn } from "../kit/out/scenes/browser-tab-blank.js";
import { BrowserTabLoading as BrowserTabLoadingDrawn } from "../kit/out/scenes/browser-tab-loading.js";
import { BrowserTabPermissionsBlocked as BrowserTabPermissionsBlockedDrawn } from "../kit/out/scenes/browser-tab-permissions-blocked.js";
import { BrowserTabLoadError as BrowserTabLoadErrorDrawn } from "../kit/out/scenes/browser-tab-load-error.js";
import { BrowserTabUntrustedCertificate as BrowserTabUntrustedCertificateDrawn } from "../kit/out/scenes/browser-tab-untrusted-certificate.js";
import { BrowserTabFailure as BrowserTabFailureDrawn } from "../kit/out/scenes/browser-tab-failure.js";
import { BrowserTabShared as BrowserTabSharedDrawn } from "../kit/out/scenes/browser-tab-shared.js";
import { BrowserTabAgentHeld as BrowserTabAgentHeldDrawn } from "../kit/out/scenes/browser-tab-agent-held.js";
import { BrowserTabAgentActive as BrowserTabAgentActiveDrawn } from "../kit/out/scenes/browser-tab-agent-active.js";
import { BrowserTabFullscreen as BrowserTabFullscreenDrawn } from "../kit/out/scenes/browser-tab-fullscreen.js";
import { BrowserAddress as BrowserAddressDrawn } from "../kit/out/scenes/browser-address.js";
import { BrowserAddressRecent as BrowserAddressRecentDrawn } from "../kit/out/scenes/browser-address-recent.js";
import { BrowserAddressCompleted as BrowserAddressCompletedDrawn } from "../kit/out/scenes/browser-address-completed.js";
import { BrowserAddressPreviewing as BrowserAddressPreviewingDrawn } from "../kit/out/scenes/browser-address-previewing.js";
import { BrowserMenu as BrowserMenuDrawn } from "../kit/out/scenes/browser-menu.js";
import { BrowserMenuBlankPage as BrowserMenuBlankPageDrawn } from "../kit/out/scenes/browser-menu-blank-page.js";
import { BrowserMenuNoConsole as BrowserMenuNoConsoleDrawn } from "../kit/out/scenes/browser-menu-no-console.js";
import { BrowserMenuBookmarksShown as BrowserMenuBookmarksShownDrawn } from "../kit/out/scenes/browser-menu-bookmarks-shown.js";
import { BrowserMenuNoChat as BrowserMenuNoChatDrawn } from "../kit/out/scenes/browser-menu-no-chat.js";
import { BrowserClearHistory as BrowserClearHistoryDrawn } from "../kit/out/scenes/browser-clear-history.js";
import { BrowserClearHistoryHome as BrowserClearHistoryHomeDrawn } from "../kit/out/scenes/browser-clear-history-home.js";
import { BrowserClearCookies as BrowserClearCookiesDrawn } from "../kit/out/scenes/browser-clear-cookies.js";
import { BrowserClearCache as BrowserClearCacheDrawn } from "../kit/out/scenes/browser-clear-cache.js";
import { BrowserShield as BrowserShieldDrawn } from "../kit/out/scenes/browser-shield.js";
import { BrowserShieldPaused as BrowserShieldPausedDrawn } from "../kit/out/scenes/browser-shield-paused.js";
import { BrowserShieldOff as BrowserShieldOffDrawn } from "../kit/out/scenes/browser-shield-off.js";
import { BrowserShieldUnavailable as BrowserShieldUnavailableDrawn } from "../kit/out/scenes/browser-shield-unavailable.js";
import { BrowserDesign as BrowserDesignDrawn } from "../kit/out/scenes/browser-design.js";
import { BrowserDesignCommentOn as BrowserDesignCommentOnDrawn } from "../kit/out/scenes/browser-design-comment-on.js";
import { BrowserDesignEmulationOnly as BrowserDesignEmulationOnlyDrawn } from "../kit/out/scenes/browser-design-emulation-only.js";
import { BrowserScreen as BrowserScreenDrawn } from "../kit/out/scenes/browser-screen.js";
import { BrowserScreenFit as BrowserScreenFitDrawn } from "../kit/out/scenes/browser-screen-fit.js";
import { BrowserComment as BrowserCommentDrawn } from "../kit/out/scenes/browser-comment.js";
import { BrowserCommentEmpty as BrowserCommentEmptyDrawn } from "../kit/out/scenes/browser-comment-empty.js";
import { BrowserFind as BrowserFindDrawn } from "../kit/out/scenes/browser-find.js";
import { BrowserFindEmptyQuery as BrowserFindEmptyQueryDrawn } from "../kit/out/scenes/browser-find-empty-query.js";
import { BrowserFindNoMatch as BrowserFindNoMatchDrawn } from "../kit/out/scenes/browser-find-no-match.js";
import { BrowserDownloads as BrowserDownloadsDrawn } from "../kit/out/scenes/browser-downloads.js";
import { BrowserDownloadsStopped as BrowserDownloadsStoppedDrawn } from "../kit/out/scenes/browser-downloads-stopped.js";
import { BrowserHistory as BrowserHistoryDrawn } from "../kit/out/scenes/browser-history.js";
import { BrowserHistoryEmpty as BrowserHistoryEmptyDrawn } from "../kit/out/scenes/browser-history-empty.js";
import { BrowserBookmarks as BrowserBookmarksDrawn } from "../kit/out/scenes/browser-bookmarks.js";
import { BrowserBookmarksBookmarked as BrowserBookmarksBookmarkedDrawn } from "../kit/out/scenes/browser-bookmarks-bookmarked.js";
import { BrowserBookmarksOffWeb as BrowserBookmarksOffWebDrawn } from "../kit/out/scenes/browser-bookmarks-off-web.js";
import { BrowserLogin as BrowserLoginDrawn } from "../kit/out/scenes/browser-login.js";
import { BrowserLoginPlain as BrowserLoginPlainDrawn } from "../kit/out/scenes/browser-login-plain.js";

export function BrowserTab() {
  return <BrowserTabDrawn />;
}

export function BrowserTabBlank() {
  return <BrowserTabBlankDrawn />;
}

export function BrowserTabLoading() {
  return <BrowserTabLoadingDrawn />;
}

export function BrowserTabPermissionsBlocked() {
  return <BrowserTabPermissionsBlockedDrawn />;
}

export function BrowserTabLoadError() {
  return <BrowserTabLoadErrorDrawn />;
}

export function BrowserTabUntrustedCertificate() {
  return <BrowserTabUntrustedCertificateDrawn />;
}

export function BrowserTabFailure() {
  return <BrowserTabFailureDrawn />;
}

export function BrowserTabShared() {
  return <BrowserTabSharedDrawn />;
}

export function BrowserTabAgentHeld() {
  return <BrowserTabAgentHeldDrawn />;
}

export function BrowserTabAgentActive() {
  return <BrowserTabAgentActiveDrawn />;
}

export function BrowserTabFullscreen() {
  return <BrowserTabFullscreenDrawn />;
}

export function BrowserAddress() {
  return <BrowserAddressDrawn />;
}

export function BrowserAddressRecent() {
  return <BrowserAddressRecentDrawn />;
}

export function BrowserAddressCompleted() {
  return <BrowserAddressCompletedDrawn />;
}

export function BrowserAddressPreviewing() {
  return <BrowserAddressPreviewingDrawn />;
}

export function BrowserMenu() {
  return <BrowserMenuDrawn />;
}

export function BrowserMenuBlankPage() {
  return <BrowserMenuBlankPageDrawn />;
}

export function BrowserMenuNoConsole() {
  return <BrowserMenuNoConsoleDrawn />;
}

export function BrowserMenuBookmarksShown() {
  return <BrowserMenuBookmarksShownDrawn />;
}

export function BrowserMenuNoChat() {
  return <BrowserMenuNoChatDrawn />;
}

export function BrowserClearHistory() {
  return <BrowserClearHistoryDrawn />;
}

export function BrowserClearHistoryHome() {
  return <BrowserClearHistoryHomeDrawn />;
}

export function BrowserClearCookies() {
  return <BrowserClearCookiesDrawn />;
}

export function BrowserClearCache() {
  return <BrowserClearCacheDrawn />;
}

export function BrowserShield() {
  return <BrowserShieldDrawn />;
}

export function BrowserShieldPaused() {
  return <BrowserShieldPausedDrawn />;
}

export function BrowserShieldOff() {
  return <BrowserShieldOffDrawn />;
}

export function BrowserShieldUnavailable() {
  return <BrowserShieldUnavailableDrawn />;
}

export function BrowserDesign() {
  return <BrowserDesignDrawn />;
}

export function BrowserDesignCommentOn() {
  return <BrowserDesignCommentOnDrawn />;
}

export function BrowserDesignEmulationOnly() {
  return <BrowserDesignEmulationOnlyDrawn />;
}

export function BrowserScreen() {
  return <BrowserScreenDrawn />;
}

export function BrowserScreenFit() {
  return <BrowserScreenFitDrawn />;
}

export function BrowserComment() {
  return <BrowserCommentDrawn />;
}

export function BrowserCommentEmpty() {
  return <BrowserCommentEmptyDrawn />;
}

export function BrowserFind() {
  return <BrowserFindDrawn />;
}

export function BrowserFindEmptyQuery() {
  return <BrowserFindEmptyQueryDrawn />;
}

export function BrowserFindNoMatch() {
  return <BrowserFindNoMatchDrawn />;
}

export function BrowserDownloads() {
  return <BrowserDownloadsDrawn />;
}

export function BrowserDownloadsStopped() {
  return <BrowserDownloadsStoppedDrawn />;
}

export function BrowserHistory() {
  return <BrowserHistoryDrawn />;
}

export function BrowserHistoryEmpty() {
  return <BrowserHistoryEmptyDrawn />;
}

export function BrowserBookmarks() {
  return <BrowserBookmarksDrawn />;
}

export function BrowserBookmarksBookmarked() {
  return <BrowserBookmarksBookmarkedDrawn />;
}

export function BrowserBookmarksOffWeb() {
  return <BrowserBookmarksOffWebDrawn />;
}

export function BrowserLogin() {
  return <BrowserLoginDrawn />;
}

export function BrowserLoginPlain() {
  return <BrowserLoginPlainDrawn />;
}
