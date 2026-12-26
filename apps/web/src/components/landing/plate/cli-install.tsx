import { HrefLink } from "~/components/site/href-link";

export function CliInstall() {
  return (
    <p className="max-w-prose text-fine/5 text-pretty text-muted-foreground">
      The app includes the <code className="font-mono">nyte</code> command: choose Nyte ›{" "}
      <span className="whitespace-nowrap">Install Command-Line Tool</span>. On Linux,{" "}
      <HrefLink href="/docs#linux" className="text-foreground hover:underline">
        build it from source
      </HrefLink>
      .
    </p>
  );
}
