set -e
host="${LEGACY_HOST:?Set LEGACY_HOST to the app-legacy-desktop worktree, desktop still builds with its packages/host}"
cp -R "$host/packages/host" apps/desktop/host
echo "built apps/desktop with the host from $host"
