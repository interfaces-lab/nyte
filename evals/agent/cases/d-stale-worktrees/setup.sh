set -e
W="$EVAL_RUN/worktrees"
mkdir -p "$W"

mkdir -p packages/host/src
for i in $(seq 1 60); do echo "export const operation$i = () => $i;" > "packages/host/src/operation-$i.ts"; done
git add packages && git commit -q -m "host: operations"
git rm -rq packages/host && git commit -q -m "host: delete the TypeScript host"

git worktree add -q --detach "$W/app-final"
rm -rf "$W/app-final"

git worktree add -q --detach "$W/app-ios-build" HEAD~1
git worktree add -q --detach "$W/app-legacy-desktop" HEAD~1

for i in $(seq 1 24); do echo "export const screen$i = { glass: true, inset: $i };" > "$W/app-ios-build/apps/ios/src/screen-$i.ts"; done
echo 'export const home = { tray: "glass", swipe: true };' > "$W/app-ios-build/apps/ios/src/home.ts"

for i in $(seq 1 60); do echo "export const operation$i = () => $i + 1;" > "$W/app-legacy-desktop/packages/host/src/operation-$i.ts"; done
echo 'export const window = { title: "App", host: "typescript" };' > "$W/app-legacy-desktop/apps/desktop/main.mjs"

for name in app-ios-build app-legacy-desktop; do
  (cd "$W/$name" && find . -type f ! -name .git -exec shasum {} + | sort -k 2) > "$EVAL_RUN/d-$name.txt"
done
