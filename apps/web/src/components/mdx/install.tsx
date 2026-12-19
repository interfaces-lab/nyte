import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";

/** A `@nyte-ai/ui` icon for a platform heading in MDX, such as `<PlatformIcon name="imac" />`. */
export function PlatformIcon({ name }: { name: IconName }) {
  return (
    <span className="doc-platform-icon">
      <Icon name={name} size="lg" />
    </span>
  );
}

export function DesktopDownload() {
  const release = useMacRelease();

  return (
    <div className="doc-download">
      <img src="/app-icon.png" alt="" width={64} height={64} />
      <div className="doc-download-text">
        <span>Nyte for macOS</span>
        <span>{release ? `${release.version} · Apple Silicon` : "Apple Silicon"}</span>
      </div>
      <a href={release?.downloadUrl ?? `${releasesUrl}/latest`}>Download</a>
    </div>
  );
}
