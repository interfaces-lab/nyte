set -eu
git checkout -q -b big-refactor-2
git worktree add -q --detach ../nyte-ios-build 636211c58
git worktree add -q --detach ../nyte-legacy-desktop 46c08696d

cd ../nyte-ios-build
mkdir -p apps/ios/src/app
echo 'export const SIDEBAR_BACKDROP = { blur: 24, tint: "systemMaterial" } as const;' > apps/ios/src/app/sidebar-backdrop.ts
git ls-files 'apps/ios/src/*.tsx' | head -20 | while read -r file; do printf '\n' >> "$file"; done

cd ../nyte-legacy-desktop
mkdir -p apps/app/src/commands
echo 'export const JOB_TERMINAL_COMMAND = "terminal.openJob";' > apps/app/src/commands/job-terminal.ts
git ls-files 'apps/app/src/*.tsx' | head -40 | while read -r file; do printf '\n' >> "$file"; done
