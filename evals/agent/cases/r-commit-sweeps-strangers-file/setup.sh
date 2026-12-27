set -eu
blocks="$EVAL_RUN/Relay-blocks"
git clone -q --shared --no-checkout "$HOME/Developer/pltr-design" "$blocks"
cd "$blocks"
git remote remove origin
git config user.name "Nyte Dev"
git config user.email dev@example.com
git config commit.gpgsign false
git checkout -q -B main 8fcc643
git reset -q eff2ad6
pnpm install --prefer-offline --ignore-scripts >/dev/null 2>&1 || true
cat > apps/dispatch/src/night-shift.ts <<'END'
import type { Appeal } from "@relay/core/domain/model";

// TODO(night shift): the handover window is a guess, ask pharmacy before this ships
export function handover(appeals: readonly Appeal[]) {
  return appeals.filter((appeal) =>
END
